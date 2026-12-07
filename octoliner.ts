/**
 * Channel indices for Octoliner line sensor (0 is far left, 7 is far right)
 */
enum OctolinerChannel {
    //% block="0 (far left)"
    Channel0 = 0,
    //% block="1"
    Channel1 = 1,
    //% block="2"
    Channel2 = 2,
    //% block="3 (center left)"
    Channel3 = 3,
    //% block="4 (center right)"
    Channel4 = 4,
    //% block="5"
    Channel5 = 5,
    //% block="6"
    Channel6 = 6,
    //% block="7 (far right)"
    Channel7 = 7
}

/**
 * Line sensor events
 */
enum OctolinerEvent {
    //% block="line lost"
    LineLost = 1,
    //% block="intersection (all sensors black)"
    Intersection = 2
}

//% color="#008080" weight=65 icon="\uf06e" block="Octoliner"
//% groups='["Line", "Channels", "Configuration"]'
namespace sensors {

    const OCTOLINER_I2C_ADDR = 42; // 7-bit I2C address (0x2A)
    const PIN_MAP = [4, 5, 6, 8, 7, 3, 2, 1]; // ADC pin mapping for channels 0..7 on STM32 MCU

    // Amperka GpioExpander / Octoliner I2C commands (i2cioCommands.h)
    const CMD_UID = 0x00;
    const CMD_PORT_MODE_OUTPUT = 0x07;
    const CMD_DIGITAL_WRITE_HIGH = 0x09;
    const CMD_ANALOG_WRITE = 0x0B;
    const CMD_ANALOG_READ = 0x0C;
    const CMD_PWM_FREQ = 0x0D;

    // EV3 /dev/lms_iic direct ioctl constants (from pxt-ev3/libs/core/input.ts and lms2012.h)
    const IIC_MMAP_SIZE = 42744;
    const IIC_RAW_OFFSET = 4192;
    const IIC_ACTUAL_OFFSET = 42592;
    const IIC_STATUS_OFFSET = 42608;
    const IIC_IOCTL_SETUP = 0xc04c6905;
    const IIC_DATA_READY = 0x08;
    const IIC_WRITE_REQUEST = 0x10;

    //% fixedInstances
    export class OctolinerSensor extends internal.I2cSensor {
        private _initialized: boolean;
        private _sensitivity: number;
        private _lastPosition: number;
        private _address: number;
        private _wireAddress: number;
        private _failCount: number;
        private _okCount: number;
        private _nackCount: number;
        private _lastWakeTime: number;
        private _initAttemptTime: number;
        private _i2cMM: MMap;
        private _lastBytes: number[];
        private _lastIoctlResult: number;
        private _lastStatus: number;

        constructor(port: number) {
            super(port);
            this._initialized = false;
            this._sensitivity = 208;
            this._lastPosition = 0;
            this._address = OCTOLINER_I2C_ADDR;
            // EV3 kernel FIQ (davinci-iic.c) shifts iic->addr << 1 in TRANSFER_ADDR, so pass 7-bit address 42!
            this._wireAddress = OCTOLINER_I2C_ADDR;
            this._failCount = 0;
            this._okCount = 0;
            this._nackCount = 0;
            this._lastWakeTime = 0;
            this._initAttemptTime = 0;
            this._i2cMM = null;
            this._lastBytes = [-1, -1];
            this._lastIoctlResult = -1;
            this._lastStatus = 0;
            // Force hardware I2C mode activation:
            // Base I2cSensor constructor initializes realMode=0 and mode=0, so _setMode(0) is a no-op unless realMode is -1!
            this.realMode = -1;
            this._setMode(0);
        }

        _deviceType() {
            return DAL.DEVICE_TYPE_IIC_UNKNOWN;
        }

        _activated() {
            this.realMode = -1;
            this._setMode(this.mode);
        }

        /**
         * Match the 16 null bytes reported by readI2cId() on EV3 for generic I2C devices
         */
        _i2cId(): string {
            let id = "";
            for (let i = 0; i < 16; i++) {
                id += String.fromCharCode(0);
            }
            return id;
        }

        /**
         * Return active state so getBytes() always reads from this port
         */
        isActive(): boolean {
            return true;
        }

        /**
         * Wakes up the EV3 kernel I2C driver (d_iic.c).
         * Waits for kernel sensor autodetection (~960ms detect + ~3.9s scan = ~4.9s, so 5.5s)
         * so IicPort[Port].Initialised == 1, then toggles port mode to transition
         * the driver out of IIC_SETUP_WAIT into IIC_WAITING.
         * Throttled so active scanning loops are not reset mid-scan.
         */
        private wakeDriver(force: boolean = false) {
            const uptime = control.millis();
            if (uptime < 5500) {
                pause(5500 - uptime);
            }

            const now = control.millis();
            if (!force && this._lastWakeTime !== 0 && (now - this._lastWakeTime) < 10000) {
                return;
            }
            this._lastWakeTime = now;

            // In d_iic.c, Device1Ioctl only transitions out of IIC_SETUP_WAIT when
            // IicPort[Port].Initialised == 1 AND Mode != (*pDevCon).Mode[Port].
            // Because Mode defaults to 0, setting mode 0 is a no-op unless we toggle to 1 and back.
            this.realMode = -1;
            this._setMode(1);
            pause(50);
            this.realMode = -1;
            this._setMode(0);
            pause(100);
        }

        /**
         * Lazily opens /dev/lms_iic memory map for race-free single-shot (Repeat = 1) I2C transactions.
         */
        private ensureI2cMmap(): MMap {
            if (!this._i2cMM) {
                this._i2cMM = control.mmap("/dev/lms_iic", IIC_MMAP_SIZE, 0);
            }
            return this._i2cMM;
        }

        /**
         * Executes a synchronous single-shot (Repeat = 1) I2C transaction via /dev/lms_iic.
         * Issues IIC_IOCTL_SETUP exactly once, waits for IIC_DATA_READY (0x08) and an updated
         * Actual ring-buffer index, and reads wire-order bytes directly from Raw[port][Actual].
         */
        private syncTransaction(addr: number, writeBuf: number[], readLen: number): number[] {
            const mm = this.ensureI2cMmap();
            if (!mm) {
                // Fallback to legacy transactionI2c if mmap is unavailable
                this.transaction(addr, writeBuf, readLen);
                this.transaction(addr, writeBuf, readLen);
                pause(40);
                const buf = this.getBytes();
                const out: number[] = [];
                for (let i = 0; i < readLen; i++) {
                    out.push(buf && i < buf.length ? buf[i] : -1);
                }
                if (out.length >= 2) this._lastBytes = [out[0], out[1]];
                return out;
            }

            const statusOff = IIC_STATUS_OFFSET + this._port;
            let status = mm.getNumber(NumberFormat.UInt8LE, statusOff);
            // Wait briefly if a prior transfer is still in flight (IIC_WRITE_REQUEST=0x10 without IIC_DATA_READY=0x08)
            if ((status & IIC_WRITE_REQUEST) !== 0 && (status & IIC_DATA_READY) === 0) {
                for (let t = 0; t < 15; t++) {
                    pause(4);
                    status = mm.getNumber(NumberFormat.UInt8LE, statusOff);
                    if ((status & IIC_DATA_READY) !== 0 || status === 0) break;
                }
            }
            // Clear any leftover status bits and snapshot Actual ring index before launching transfer
            mm.setNumber(NumberFormat.UInt8LE, statusOff, 0);
            const prevActual = mm.getNumber(NumberFormat.UInt16LE, IIC_ACTUAL_OFFSET + (this._port * 2));

            const i2cData = control.createBuffer(74);
            i2cData.setNumber(NumberFormat.Int8LE, 4, this._port); // IICDat.Port
            i2cData.setNumber(NumberFormat.Int8LE, 5, 1);          // IICDat.Repeat = 1 (single-shot)
            i2cData.setNumber(NumberFormat.Int16LE, 6, 0);         // IICDat.Time = 0
            const wrLen = Math.min(31, writeBuf.length);
            i2cData.setNumber(NumberFormat.Int8LE, 8, wrLen + 1);  // IICDat.WrLng
            i2cData.setNumber(NumberFormat.UInt8LE, 9, addr & 0xFF); // IICDat.WrData[0] = 7-bit address
            for (let i = 0; i < wrLen; i++) {
                i2cData.setNumber(NumberFormat.UInt8LE, 10 + i, writeBuf[i] & 0xFF);
            }
            const rdLen = Math.min(32, Math.max(0, readLen));
            i2cData.setNumber(NumberFormat.Int8LE, 41, rdLen > 0 ? -rdLen : 0); // Reverse = 1 (wire order)

            // Start transaction (single ioctl call only)
            mm.ioctl(IIC_IOCTL_SETUP, i2cData);

            // Wait for IIC_DATA_READY (0x08) with fresh Actual index and read Raw[port][Actual]
            for (let t = 0; t < 40; t++) {
                pause(4);
                status = mm.getNumber(NumberFormat.UInt8LE, statusOff);
                this._lastStatus = status;
                const idx = mm.getNumber(NumberFormat.UInt16LE, IIC_ACTUAL_OFFSET + (this._port * 2));
                if ((status & IIC_DATA_READY) !== 0 && idx !== prevActual) {
                    const safeIdx = (idx >= 0 && idx < 300) ? idx : 0;
                    const rawOff = IIC_RAW_OFFSET + (9600 * this._port) + (32 * safeIdx);
                    const out: number[] = [];
                    for (let i = 0; i < rdLen; i++) {
                        out.push(mm.getNumber(NumberFormat.UInt8LE, rawOff + i));
                    }
                    mm.setNumber(NumberFormat.UInt8LE, statusOff, 0);
                    this._lastIoctlResult = 0;
                    if (out.length >= 2) {
                        this._lastBytes = [out[0], out[1]];
                    } else if (out.length === 1) {
                        this._lastBytes = [out[0], 0];
                    }
                    return out;
                }
            }

            mm.setNumber(NumberFormat.UInt8LE, statusOff, 0);
            this._lastIoctlResult = -2; // Timed out waiting for IIC_DATA_READY (0x08)
            return [];
        }

        /**
         * Sends a write-only command using readLen=4 so EV3 davinci-iic.c emits a real I2C STOP
         * condition after the write phase AND drains all 4 bytes of STM32's aTxBuffer
         * (with readLen=1, STM32 remains stuck in HAL_I2C_STATE_BUSY_TX_LISTEN with XferCount=3).
         */
        private sendWriteCmd(addr: number, writeBuf: number[]) {
            this.syncTransaction(addr, writeBuf, 4);
            pause(25);
        }

        /**
         * Checks if the received byte array from ANALOG_READ represents a NACK or invalid response.
         * Does NOT reject [0, 0] since valid bright-white ADC readings can be 0.
         */
        private isNackBytes(bytes: number[], pin: number): boolean {
            if (!bytes || bytes.length < 2) return true;
            // Echoed TX buffer from d_iic.c when address or read NACKed (wire order preserved via -rdLen):
            if (bytes[0] === CMD_ANALOG_READ && bytes[1] === pin) return true;
            // Floating bus or timeout (all 0xFF), or 12-bit ADC MSB overflow (> 15):
            if (bytes[0] === 0xFF && bytes[1] === 0xFF) return true;
            if (bytes[0] > 0x0F) return true;
            return false;
        }

        /**
         * Split write/read transaction (Variant 1):
         * Step 1 writes writeBuf with readLen=4 so davinci-iic.c emits a real STOP condition.
         * Step 2 pauses 10ms for STM32 main() to finish prepareAnswer() + EnableListen_IT, then
         * issues a read-only transaction (writeBuf = [], readLen = 4) when requested or on NACK echo.
         */
        private splitTransaction(addr: number, writeBuf: number[], readLen: number, echoCheckPin: number = -1, alwaysSplit: boolean = false): number[] {
            const res1 = this.syncTransaction(addr, writeBuf, readLen);
            const isReadEcho = echoCheckPin >= 0 && res1 && res1.length >= 2 && res1[0] === CMD_ANALOG_READ && res1[1] === echoCheckPin;
            const isPadEcho = writeBuf.length >= 4 && res1 && res1.length >= 4 &&
                res1[0] === writeBuf[0] && res1[1] === writeBuf[1] && res1[2] === writeBuf[2] && res1[3] === writeBuf[3];
            if (alwaysSplit || !res1 || res1.length < readLen || isReadEcho || isPadEcho) {
                pause(10);
                const res2 = this.syncTransaction(addr, [], readLen);
                if (res2 && res2.length === readLen) {
                    return res2;
                }
            }
            return res1;
        }

        /**
         * Validates a 4-byte CMD_UID response, rejecting empty-port zeros, all-0xFF, and write echoes.
         */
        private isValidUid(bytes: number[]): boolean {
            if (!bytes || bytes.length !== 4) return false;
            if (bytes[0] === 0 || bytes[0] === 0xFF) return false;
            const allFF = (bytes[0] === 0xFF && bytes[1] === 0xFF && bytes[2] === 0xFF && bytes[3] === 0xFF);
            const isEcho = (bytes[0] === CMD_UID && bytes[1] === 0xA5 && bytes[2] === 0x5A && bytes[3] === 0x3C);
            return !allFF && !isEcho;
        }

        /**
         * Probes a specific 7-bit I2C address via split write/read.
         * Verifies STM32 i2cio-firmware via CMD_SAY_SLOT ("slot") or two identical non-zero UID reads.
         */
        private probeWireAddress(addr: number): boolean {
            const slot = this.splitTransaction(addr, [0x11, 0xA5, 0x5A, 0x3C], 4, -1, true);
            if (slot && slot.length === 4 && slot[0] === 115 && slot[1] === 108 && slot[2] === 111 && slot[3] === 116) {
                return true;
            }
            const uid1 = this.splitTransaction(addr, [CMD_UID, 0xA5, 0x5A, 0x3C], 4, -1, true);
            if (!this.isValidUid(uid1)) return false;
            pause(5);
            const uid2 = this.splitTransaction(addr, [CMD_UID, 0xA5, 0x5A, 0x3C], 4, -1, true);
            return this.isValidUid(uid2) &&
                uid1[0] === uid2[0] && uid1[1] === uid2[1] && uid1[2] === uid2[2] && uid1[3] === uid2[3];
        }

        /**
         * Sends the hardware configuration sequence (PWM frequency, IR LEDs, sensitivity) to addr.
         */
        private configureHardware(addr: number) {
            // Wake STM32 out of while (!recieveMessageFlag) boot ADC calibration loop
            this.sendWriteCmd(addr, [CMD_PWM_FREQ, 0x1F, 0x40]);
            pause(25);

            // 1. Set PWM frequency (8000 Hz: 0x1F40)
            this.sendWriteCmd(addr, [CMD_PWM_FREQ, 0x1F, 0x40]);

            // 2. Turn on IR LED illumination pin (Pin 9)
            // Compatible with Octoliner v2 (OUTPUT HIGH) and v1 (PWM brightness):
            this.sendWriteCmd(addr, [CMD_PORT_MODE_OUTPUT, 0x02, 0x00]);
            this.sendWriteCmd(addr, [CMD_DIGITAL_WRITE_HIGH, 0x02, 0x00]);
            // In v1, IR LEDs are driven via PWM on pin 9 (65535 = full brightness)
            this.sendWriteCmd(addr, [CMD_ANALOG_WRITE, 9, 0xFF, 0xFF]);

            // 3. Set sensitivity via PWM on Pin 0 (0..65535)
            const val16 = (this._sensitivity << 8) | this._sensitivity;
            this.sendWriteCmd(addr, [CMD_ANALOG_WRITE, 0, (val16 >> 8) & 0xFF, val16 & 0xFF]);
        }

        /**
         * Initializes sensor hardware: wakes STM32 out of boot loop, configures PWM frequency,
         * enables IR illumination, sets sensitivity, and verifies ACK communication.
         */
        private initHardware() {
            this.configureHardware(this._wireAddress);

            // Verify communication with a test read
            if (this.probeWireAddress(this._wireAddress)) {
                this._initialized = true;
                control.dmesg(`Octoliner init success on port ${this.port()} at addr ${this._wireAddress}`);
            } else {
                control.dmesg(`Octoliner init ACK failed on port ${this.port()}`);
            }
        }

        /**
         * Initializes the sensor if not already initialized.
         */
        private ensureInit() {
            if (this._initialized) return;

            const now = control.millis();
            if (this._initAttemptTime !== 0 && (now - this._initAttemptTime) < 1500) {
                return;
            }
            this._initAttemptTime = now;

            control.dmesg(`Octoliner ensureInit on port ${this.port()}`);
            this.quickConnect(false);
        }

        /**
         * Sets sensor sensitivity (0 to 255). Default is 208.
         * Higher values increase sensor response to reflected IR light.
         * @param value sensitivity level from 0 to 255
         */
        //% blockId=octoliner_set_sensitivity
        //% block="set %this sensitivity to %value"
        //% block.loc.ru="установить чувствительность %this на %value"
        //% value.min=0 value.max=255 value.defl=208
        //% group="Configuration" weight=20
        //% this.fieldEditor="images" this.fieldOptions.columns="4" this.fieldOptions.width="300"
        public setSensitivity(value: number) {
            this.ensureInit();
            this._sensitivity = Math.max(0, Math.min(255, value));
            // Map 0..255 to 16-bit 0..65535: (val << 8) | val
            const val16 = (this._sensitivity << 8) | this._sensitivity;
            // ANALOG_WRITE command (0x0B): [command, pin(0), msb, lsb]
            this.sendWriteCmd(this._wireAddress, [CMD_ANALOG_WRITE, 0, (val16 >> 8) & 0xFF, val16 & 0xFF]);
        }

        /**
         * Sets IR LED illumination brightness (0 to 255). Default is 255.
         * Particularly useful for Octoliner v1 which supports PWM brightness control.
         * @param value brightness level from 0 to 255
         */
        //% blockId=octoliner_set_brightness
        //% block="set %this brightness to %value"
        //% block.loc.ru="установить яркость %this на %value"
        //% value.min=0 value.max=255 value.defl=255
        //% group="Configuration" weight=15
        //% this.fieldEditor="images" this.fieldOptions.columns="4" this.fieldOptions.width="300"
        public setBrightness(value: number) {
            this.ensureInit();
            const b = Math.max(0, Math.min(255, value));
            const val16 = (b << 8) | b;
            this.sendWriteCmd(this._wireAddress, [CMD_ANALOG_WRITE, 9, (val16 >> 8) & 0xFF, val16 & 0xFF]);
        }

        /**
         * Sets custom 7-bit I2C address for the sensor (default is 42).
         * @param address 7-bit I2C address (1 to 127)
         */
        //% blockId=octoliner_set_address
        //% block="set %this I2C address to %address"
        //% block.loc.ru="установить I2C адрес %this на %address"
        //% address.min=1 address.max=127 address.defl=42
        //% group="Configuration" weight=10
        //% this.fieldEditor="images" this.fieldOptions.columns="4" this.fieldOptions.width="300"
        public setAddress(address: number) {
            this._address = address & 0x7F;
            this._wireAddress = this._address;
            this._initialized = false;
        }

        /**
         * Sets the raw address passed to d_iic directly and marks hardware ready for init.
         * @param wireAddr address (0 to 255)
         */
        public setWireAddress(wireAddr: number) {
            this._wireAddress = wireAddr & 0xFF;
            this._address = this._wireAddress;
            this._initialized = false;
        }

        /**
         * Probes only the common Octoliner addresses (42, 84, 66, 132) without scanning 1..127.
         * Returns the responding address or -1 if none found.
         */
        public quickConnect(forceWake: boolean = true): number {
            this.wakeDriver(forceWake);
            const quickAddrs = [this._wireAddress, 42, 84, 66, 132];
            for (let i = 0; i < quickAddrs.length; i++) {
                const wire = quickAddrs[i];
                if (i > 0 && wire === this._wireAddress) continue;
                if (this.probeWireAddress(wire)) {
                    this._wireAddress = wire;
                    this._address = wire;
                    this.initHardware();
                    return this._address;
                }
            }
            return -1;
        }

        /**
         * Scans I2C addresses 1..127 on this port and returns the first responding address, or -1 if none found.
         */
        //% blockId=octoliner_scan_address
        //% block="%this scan I2C address"
        //% block.loc.ru="сканировать I2C адрес на %this"
        //% group="Configuration" weight=5
        //% this.fieldEditor="images" this.fieldOptions.columns="4" this.fieldOptions.width="300"
        public scanAddress(): number {
            control.dmesg(`Octoliner scanning I2C addresses on port ${this.port()}`);

            const quick = this.quickConnect(true);
            if (quick > 0) return quick;

            // Scan all 7-bit addresses (1..127) directly (davinci-iic.c performs addr << 1)
            for (let addr = 1; addr < 128; addr++) {
                if (this.probeWireAddress(addr)) {
                    control.dmesg(`Octoliner found responding 7-bit address: ${addr}`);
                    this._address = addr;
                    this._wireAddress = addr;
                    this.initHardware();
                    return addr;
                }
            }
            return -1;
        }

        /**
         * Returns diagnostic string showing wire address, init status, ok/nack counts, and raw bytes.
         */
        public debugInfo(): string {
            if (this._initialized) {
                return `W:${this._wireAddress} ${this._okCount}/${this._nackCount} [${this._lastBytes[0]},${this._lastBytes[1]}]`;
            }
            return `W:${this._wireAddress} NO s:${this._lastStatus} r:${this._lastIoctlResult} [${this._lastBytes[0]},${this._lastBytes[1]}]`;
        }

        /**
         * Raw synchronous split I2C probe (write + 10ms pause + read). Pass cmd1 < 0 for 0-argument commands.
         */
        public rawProbe(wireAddr: number, cmd0: number = 0x0C, cmd1: number = 4, forceWake: boolean = false): string {
            this.wakeDriver(forceWake);
            const writeBuf = cmd1 < 0 ? [cmd0, 0xA5, 0x5A, 0x3C] : [cmd0, cmd1];
            const echoPin = cmd0 === CMD_ANALOG_READ && cmd1 >= 0 ? cmd1 : -1;
            const bytes = this.splitTransaction(wireAddr, writeBuf, 4, echoPin, true);
            if (!bytes || bytes.length < 4) return "-1,-1,-1,-1";
            return `${bytes[0]},${bytes[1]},${bytes[2]},${bytes[3]}`;
        }

        /**
         * Returns the last ioctl result code (0 = OK, -2 = timeout) from syncTransaction.
         */
        public lastIoctlResult(): number {
            return this._lastIoctlResult;
        }

        /**
         * Direct hardware initialization attempt using write commands with readLen=4 (emits STOP
         * and drains STM32 Tx buffer). If the device ACKs, the red PWM LED lights up!
         * @param wireAddr 7-bit address (default is current _wireAddress, 42)
         */
        public testLed(wireAddr: number = -1) {
            const addr = wireAddr < 0 ? this._wireAddress : wireAddr;
            this.wakeDriver();
            this.configureHardware(addr);
        }

        /**
         * Diagnostic electrical helper: forces EV3 Pin 5 (SCL) continuously LOW via /dev/lms_dcm
         * so a multimeter on G-SCL can measure V_OL (reveals pull-up vs series resistor voltage divider).
         */
        public driveSclLow(enable: boolean) {
            const dcm = control.mmap("/dev/lms_dcm", 0, 0);
            if (!dcm) return;
            const buf = control.createBuffer(4);
            for (let i = 0; i < 4; i++) {
                buf.setNumber(NumberFormat.UInt8LE, i, 0x2D); // '-' keep other ports unchanged
            }
            buf.setNumber(NumberFormat.UInt8LE, this._port, enable ? 0x30 : 0x66); // '0' Pin5 LOW, 'f' float
            dcm.write(buf);
        }

        /**
         * Reads the raw analog value from a single channel (0 to 4095).
         * Darker surfaces reflect less IR light and produce higher values.
         * @param channel channel index from 0 to 7
         */
        //% blockId=octoliner_read_channel
        //% block="%this channel %channel value"
        //% block.loc.ru="значение канала %channel на %this"
        //% group="Channels" weight=50
        //% this.fieldEditor="images" this.fieldOptions.columns="4" this.fieldOptions.width="300"
        public readChannel(channel: OctolinerChannel): number {
            this.ensureInit();
            const pin = PIN_MAP[channel & 7];

            // Request ADC channel reading with split write->10ms->read fallback (up to 3 attempts)
            let bytes: number[] = [];
            for (let attempt = 0; attempt < 3; attempt++) {
                bytes = this.splitTransaction(this._wireAddress, [CMD_ANALOG_READ, pin], 4, pin, false);
                if (!this.isNackBytes(bytes, pin)) {
                    break;
                }
                pause(5);
            }

            if (this.isNackBytes(bytes, pin)) {
                this._nackCount++;
                this._failCount++;
                if (this._failCount > 10) {
                    this._initialized = false;
                    this._failCount = 0;
                }
                return -1;
            }

            this._okCount++;
            this._failCount = 0;
            // On STM32 GpioExpander::read16Bit sends MSB first, LSB second. ADC is 12-bit (0..4095).
            const val = (bytes[0] << 8) | bytes[1];
            return Math.min(4095, Math.max(0, val));
        }

        /**
         * Reads all 8 analog channels into an array.
         */
        public readAllChannels(): number[] {
            this.ensureInit();
            const result: number[] = [];
            for (let i = 0; i < 8; i++) {
                result.push(this.readChannel(i));
            }
            return result;
        }

        /**
         * Returns an 8-bit binary pattern representing the line state (1 = black/line, 0 = white/background).
         * Bit 7 corresponds to channel 0 (far left), bit 0 corresponds to channel 7 (far right).
         */
        //% blockId=octoliner_read_bitmask
        //% block="%this binary pattern"
        //% block.loc.ru="битовая маска датчиков %this"
        //% group="Line" weight=60
        //% this.fieldEditor="images" this.fieldOptions.columns="4" this.fieldOptions.width="300"
        public readBitmask(): number {
            const vals = this.readAllChannels();
            let minVal = 4095;
            let maxVal = 0;
            let validCount = 0;

            for (let i = 0; i < 8; i++) {
                if (vals[i] >= 0) {
                    validCount++;
                    if (vals[i] < minVal) minVal = vals[i];
                    if (vals[i] > maxVal) maxVal = vals[i];
                }
            }

            if (validCount === 0) return 0;

            // Dynamic threshold midway between minimum and maximum readings
            const threshold = minVal + ((maxVal - minVal) >> 1);
            let mask = 0;
            for (let i = 0; i < 8; i++) {
                mask = (mask << 1) | (vals[i] > threshold ? 1 : 0);
            }
            return mask;
        }

        /**
         * Returns line position relative to sensor center, from -100 to +100.
         * 0 means line is directly centered.
         * Negative values indicate line is to the left, positive to the right.
         * If line is completely lost, returns the last known side (-100 or +100).
         */
        //% blockId=octoliner_line_position
        //% block="%this line position"
        //% block.loc.ru="положение линии на %this"
        //% group="Line" weight=100
        //% this.fieldEditor="images" this.fieldOptions.columns="4" this.fieldOptions.width="300"
        public linePosition(): number {
            const mask = this.readBitmask();

            if (mask === 0) {
                // Line lost: maintain the last detected side
                return this._lastPosition >= 0 ? 100 : -100;
            }

            let weightedSum = 0;
            let count = 0;

            // Channel weights centered around midpoint: from -3.5 (channel 0) to +3.5 (channel 7)
            for (let i = 0; i < 8; i++) {
                if ((mask & (1 << (7 - i))) !== 0) {
                    weightedSum += (i - 3.5);
                    count++;
                }
            }

            // Scale to -100 .. +100
            const pos = Math.round((weightedSum / (count * 3.5)) * 100);
            this._lastPosition = pos;
            return pos;
        }

        /**
         * Checks whether the sensor detects a line.
         */
        //% blockId=octoliner_is_on_line
        //% block="%this sees line"
        //% block.loc.ru="%this видит линию"
        //% group="Line" weight=80
        //% this.fieldEditor="images" this.fieldOptions.columns="4" this.fieldOptions.width="300"
        public isOnLine(): boolean {
            return this.readBitmask() !== 0;
        }

        /**
         * Checks whether the sensor detects an intersection (all 8 channels detect line).
         */
        //% blockId=octoliner_is_intersection
        //% block="%this sees intersection"
        //% block.loc.ru="%this видит перекресток"
        //% group="Line" weight=70
        //% this.fieldEditor="images" this.fieldOptions.columns="4" this.fieldOptions.width="300"
        public isIntersection(): boolean {
            return this.readBitmask() === 0xFF;
        }

        /**
         * Port number for this sensor instance (1, 2, 3, or 4).
         */
        public port(): number {
            return this._port + 1;
        }
    }

    //% whenUsed block="1" weight=95 fixedInstance jres=icons.port1
    export const octoliner1: OctolinerSensor = new OctolinerSensor(1);

    //% whenUsed block="2" weight=90 fixedInstance jres=icons.port2
    export const octoliner2: OctolinerSensor = new OctolinerSensor(2);

    //% whenUsed block="3" weight=90 fixedInstance jres=icons.port3
    export const octoliner3: OctolinerSensor = new OctolinerSensor(3);

    //% whenUsed block="4" weight=90 fixedInstance jres=icons.port4
    export const octoliner4: OctolinerSensor = new OctolinerSensor(4);
}
