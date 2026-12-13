/**
 * Channel indices for Octoliner line sensor (0 is far right, 7 is far left when sensors face down)
 */
enum OctolinerChannel {
    //% block="0 (far right)"
    Channel0 = 0,
    //% block="1"
    Channel1 = 1,
    //% block="2"
    Channel2 = 2,
    //% block="3 (center right)"
    Channel3 = 3,
    //% block="4 (center left)"
    Channel4 = 4,
    //% block="5"
    Channel5 = 5,
    //% block="6"
    Channel6 = 6,
    //% block="7 (far left)"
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

/**
 * Reading mode for Octoliner line position
 */
enum OctolinerMode {
    //% block="digital"
    Digital = 0,
    //% block="analog"
    Analog = 1
}

namespace sensors {

    const OCTOLINER_I2C_ADDR = 42; // Factory 7-bit I2C address (0x2A)
    const OCTOLINER_EV3_SAFE_ADDR = 82; // EV3-safe 7-bit I2C address (0x52, outside EV3 d_iic.c 0x01..0x50 autodetect!)
    const PIN_MAP = [4, 5, 6, 8, 7, 3, 2, 1]; // ADC pin mapping for channels 0..7 on STM32 MCU

    // Amperka GpioExpander / Octoliner I2C commands (i2cioCommands.h)
    const CMD_UID = 0x00;
    const CMD_CHANGE_I2C_ADDR = 0x02;
    const CMD_SAVE_I2C_ADDR = 0x03;
    const CMD_PORT_MODE_INPUT = 0x04;
    const CMD_PORT_MODE_OUTPUT = 0x07;
    const CMD_DIGITAL_READ = 0x08;
    const CMD_DIGITAL_WRITE_HIGH = 0x09;
    const CMD_DIGITAL_WRITE_LOW = 0x0A;
    const CMD_ANALOG_WRITE = 0x0B;
    const CMD_ANALOG_READ = 0x0C;
    const CMD_PWM_FREQ = 0x0D;
    const CMD_SAY_SLOT = 0x11;

    // Virtual port bitmask for Octoliner's 8 sensor pins (pins 1..8 = 0x01FE).
    // Leaves Pin 0 (PWM sensitivity) and Pin 9 (IR LEDs) untouched.
    const SENSOR_PINS_MASK_HI = 0x01;
    const SENSOR_PINS_MASK_LO = 0xFE;

    // EV3 /dev/lms_analog InConn offset for passive diagnostic port inspection
    const ANALOG_OFF_IN_CONN = 5160;
    const ANALOG_MMAP_SIZE = 5172;

    //% fixedInstances
    export class OctolinerSensor extends internal.I2cSensor {
        private readonly _bus: FastI2cBus;
        private _analogMM: MMap;
        private _analogChecked: boolean;
        private _initialized: boolean;
        private _sensitivity: number;
        private _lastPosition: number;
        private _address: number;
        private _wireAddress: number;
        private _failCount: number;
        private _okCount: number;
        private _nackCount: number;
        private _initAttemptTime: number;
        private _lastBytes: number[];
        private _lastIoctlResult: number;
        private _lastStatus: number;
        private _lastValues: number[];
        private _digitalInputReady: boolean;
        private _lastMask: number;
        private _whiteRef: number;
        private _blackRef: number;
        private _anlgMin: number;
        private _anlgSpread: number;

        // Pre-allocated buffers for zero-allocation FastI2cBus transactions
        private readonly _cmd1: Buffer;
        private readonly _cmd2: Buffer;
        private readonly _cmd3: Buffer;
        private readonly _cmd4: Buffer;
        private readonly _rd2: Buffer;
        private readonly _rd4: Buffer;

        constructor(port: number) {
            super(port);
            this._bus = sensors.fastI2c(port);
            this._analogMM = null;
            this._analogChecked = false;
            this._initialized = false;
            this._sensitivity = 208;
            this._lastPosition = 0;
            this._address = OCTOLINER_EV3_SAFE_ADDR;
            this._wireAddress = OCTOLINER_EV3_SAFE_ADDR;
            this._failCount = 0;
            this._okCount = 0;
            this._nackCount = 0;
            this._initAttemptTime = 0;
            this._lastBytes = [-1, -1];
            this._lastIoctlResult = -1;
            this._lastStatus = 0;
            this._lastValues = [-1, -1, -1, -1, -1, -1, -1, -1];
            this._digitalInputReady = false;
            this._lastMask = -1;
            this._whiteRef = -1;
            this._blackRef = -1;
            this._anlgMin = 0;
            this._anlgSpread = 0;

            this._cmd1 = control.createBuffer(1);
            this._cmd2 = control.createBuffer(2);
            this._cmd3 = control.createBuffer(3);
            this._cmd4 = control.createBuffer(4);
            this._rd2 = control.createBuffer(2);
            this._rd4 = control.createBuffer(4);

            // Do NOT call _setMode(0): that invokes setI2cMode() and wakes kernel d_iic!
            this.realMode = 0;
            this.mode = 0;
        }

        _deviceType() {
            return DAL.DEVICE_TYPE_IIC_UNKNOWN;
        }

        _activated() {
            // Keep d_iic inactive when using FastI2cBus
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
         * Return active state so sensor queries always run on this port
         */
        isActive(): boolean {
            return true;
        }

        /**
         * Returns EV3 kernel AnalogOff.InConn value for this port (120=IIC, 119=NXT analog, 122=UART, 126=NONE, -1=unavailable).
         */
        public analogConn(): number {
            if (!this._analogChecked) {
                this._analogChecked = true;
                this._analogMM = control.mmap("/dev/lms_analog", ANALOG_MMAP_SIZE, 0);
            }
            if (!this._analogMM) return -1;
            return this._analogMM.getNumber(NumberFormat.UInt8LE, ANALOG_OFF_IN_CONN + this._port);
        }

        /**
         * Returns FastI2cBus status string for diagnostics ("FAST:100k" or "NO_MEM").
         */
        public tstStatus(): string {
            const ok = this._bus.init();
            const st = this._bus.getStats();
            return ok && st.hwAvailable ? `FAST:${st.freqKhz}k` : "NO_MEM";
        }

        /**
         * Ensures the fast I2C bus is initialized on this port.
         */
        public recoverBus(wireAddr: number = -1): boolean {
            return this._bus.init();
        }

        /**
         * Returns current bus status / stretch counters for diagnostics.
         */
        public busPins(): string {
            if (!this._bus.init()) return "NO_MEM";
            const st = this._bus.getStats();
            return `${st.freqKhz}k:${st.okCount}/${st.nackCount}`;
        }

        private packWrite(bytes: number[]): Buffer {
            const len = bytes.length;
            let buf: Buffer;
            if (len === 1) buf = this._cmd1;
            else if (len === 2) buf = this._cmd2;
            else if (len === 3) buf = this._cmd3;
            else if (len === 4) buf = this._cmd4;
            else buf = control.createBuffer(len);
            for (let i = 0; i < len; i++) {
                buf.setNumber(NumberFormat.UInt8LE, i, bytes[i] & 0xFF);
            }
            return buf;
        }

        /**
         * Executes an I2C command against STM32 i2cio-firmware via FastI2cBus:
         * - Write phase ends in a real STOP condition so STM32 triggers STOPF -> prepareAnswer().
         * - Read phase runs as a separate read transaction (NOT Repeated START) with NACK + STOP.
         */
        private fastTransfer(addr: number, writeBuf: Buffer, readBuf: Buffer): boolean {
            if (!this._bus.init()) {
                this._lastIoctlResult = -3;
                this._lastStatus = 0xE0;
                return false;
            }

            const addr7 = addr & 0x7F;
            const hasWrite = writeBuf && writeBuf.length > 0;
            const hasRead = readBuf && readBuf.length > 0;

            if (hasWrite && hasRead) {
                const rc = this._bus.transferStopRead(addr7, writeBuf, readBuf, 60);
                if (rc === 0) {
                    this._lastStatus = 0x08;
                    this._lastIoctlResult = 0;
                    if (readBuf.length >= 2) {
                        this._lastBytes = [readBuf[0], readBuf[1]];
                    }
                    return true;
                }
                if (rc !== -5) {
                    this._lastStatus = 0x10; // NACK_W / bus error
                    this._lastIoctlResult = -1;
                    return false;
                }
                // Write phase succeeded; STM32 still preparing answer -> retry read phase
                for (let attempt = 0; attempt < 4; attempt++) {
                    if (attempt < 3) {
                        const tStop = control.micros();
                        let spins = 0;
                        while ((control.micros() - tStop) < 80 && spins < 2000) {
                            spins++;
                        }
                    } else {
                        pause(1);
                    }
                    if (this._bus.transaction(addr7, null, readBuf)) {
                        this._lastStatus = 0x08;
                        this._lastIoctlResult = 0;
                        if (readBuf.length >= 2) {
                            this._lastBytes = [readBuf[0], readBuf[1]];
                        }
                        return true;
                    }
                }
                this._lastStatus = 0x20; // NACK_R
                this._lastIoctlResult = -2;
                return false;
            }

            if (hasWrite) {
                if (!this._bus.transaction(addr7, writeBuf, null)) {
                    this._lastStatus = 0x10; // NACK_W
                    this._lastIoctlResult = -1;
                    return false;
                }
                pause(2);
                this._lastStatus = 0;
                this._lastIoctlResult = 0;
                return true;
            }

            if (!hasRead) {
                return true;
            }

            for (let attempt = 0; attempt < 4; attempt++) {
                if (this._bus.transaction(addr7, null, readBuf)) {
                    this._lastStatus = 0x08;
                    this._lastIoctlResult = 0;
                    if (readBuf.length >= 2) {
                        this._lastBytes = [readBuf[0], readBuf[1]];
                    }
                    return true;
                }
                this._lastStatus = 0x20; // NACK_R
                pause(1);
            }

            this._lastIoctlResult = -2;
            return false;
        }

        /**
         * Sends a write-only command ending in a real STOP condition.
         */
        private sendWriteCmd(addr: number, writeBuf: number[]) {
            this.fastTransfer(addr, this.packWrite(writeBuf), null);
        }

        /**
         * Checks if the 2-byte response from ANALOG_READ represents an invalid/missing response.
         * Does NOT reject [0, 0] since valid bright-white ADC readings can be 0.
         */
        private isNackBytes(msb: number, lsb: number): boolean {
            if (msb === 0xFF && lsb === 0xFF) return true;
            if (msb > 0x0F) return true;
            return false;
        }

        /**
         * Checks if the 2-byte response from DIGITAL_READ (0x08) is valid.
         * STM32 i2cio-firmware has GPIO_COUNT = 10 (pins 0..9), so upper 6 bits (15..10) are always 0.
         */
        private isValidDigitalPort(msb: number): boolean {
            return (msb & 0xFC) === 0;
        }

        /**
         * Switches ONLY Octoliner sensor pins 1..8 (0x01FE) to digital Schmitt-trigger input mode
         * for single-transaction fast reads. Leaves Pin 0 (PWM sensitivity) and Pin 9 (IR LEDs) untouched.
         */
        private ensureDigitalInputMode() {
            if (this._digitalInputReady) return;
            this.sendWriteCmd(this._wireAddress, [CMD_PORT_MODE_INPUT, SENSOR_PINS_MASK_HI, SENSOR_PINS_MASK_LO]);
            this._digitalInputReady = true;
        }

        /**
         * Validates a 4-byte CMD_UID response, rejecting zeros and all-0xFF.
         */
        private isValidUidBuf(buf: Buffer): boolean {
            if (!buf || buf.length !== 4) return false;
            const b0 = buf[0];
            const b1 = buf[1];
            const b2 = buf[2];
            const b3 = buf[3];
            const allZero = (b0 === 0 && b1 === 0 && b2 === 0 && b3 === 0);
            const allFF = (b0 === 0xFF && b1 === 0xFF && b2 === 0xFF && b3 === 0xFF);
            return !allZero && !allFF;
        }

        /**
         * Probes a specific 7-bit I2C address via FastI2cBus.
         * Verifies STM32 i2cio-firmware via CMD_SAY_SLOT ("slot") or two consistent non-zero UID reads.
         */
        private probeWireAddress(addr: number): boolean {
            this._cmd1[0] = CMD_SAY_SLOT;
            if (this.fastTransfer(addr, this._cmd1, this._rd4)) {
                if (this._rd4[0] === 115 && this._rd4[1] === 108 && this._rd4[2] === 111 && this._rd4[3] === 116) {
                    return true;
                }
            }
            this._cmd1[0] = CMD_UID;
            if (!this.fastTransfer(addr, this._cmd1, this._rd4) || !this.isValidUidBuf(this._rd4)) {
                return false;
            }
            const u0 = this._rd4[0];
            const u1 = this._rd4[1];
            const u2 = this._rd4[2];
            const u3 = this._rd4[3];
            pause(4);
            this._cmd1[0] = CMD_UID;
            if (!this.fastTransfer(addr, this._cmd1, this._rd4) || !this.isValidUidBuf(this._rd4)) {
                return false;
            }
            return this._rd4[0] === u0 && this._rd4[1] === u1 && this._rd4[2] === u2 && this._rd4[3] === u3;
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

            // 2. Turn on IR LED illumination pin (Pin 9, OUTPUT HIGH for both Octoliner v1 & v2)
            this.sendWriteCmd(addr, [CMD_PORT_MODE_OUTPUT, 0x02, 0x00]);
            this.sendWriteCmd(addr, [CMD_DIGITAL_WRITE_HIGH, 0x02, 0x00]);

            // 3. Set sensitivity via PWM on Pin 0 (0..65535)
            const val16 = (this._sensitivity << 8) | this._sensitivity;
            this.sendWriteCmd(addr, [CMD_ANALOG_WRITE, 0, (val16 >> 8) & 0xFF, val16 & 0xFF]);
        }

        /**
         * Changes the sensor's hardware 7-bit I2C address (8..119) via CHANGE_I2C_ADDR (0x02),
         * verifies it replies on the new address, and optionally commits it to STM32 flash via SAVE_I2C_ADDR (0x03).
         */
        public changeHardwareAddress(newAddr: number, saveToFlash: boolean = true): boolean {
            const target = newAddr & 0x7F;
            if (target < 8 || target > 119) return false;
            this._bus.init();
            const oldAddr = this._wireAddress & 0x7F;
            if (oldAddr === target) {
                return this.probeWireAddress(target);
            }

            // Ensure STM32 is awake out of while (!recieveMessageFlag) boot ADC calibration loop
            this.sendWriteCmd(oldAddr, [CMD_PWM_FREQ, 0x1F, 0x40]);
            pause(25);

            // 1. Switch STM32 I2C1 slave address in RAM
            this.sendWriteCmd(oldAddr, [CMD_CHANGE_I2C_ADDR, target]);
            pause(50);

            // 2. Verify STM32 responds on the new address BEFORE writing flash
            if (!this.probeWireAddress(target)) {
                return false;
            }
            this._wireAddress = target;
            this._address = target;

            // 3. Persist new address to STM32 internal flash (only after verification passed)
            if (saveToFlash) {
                this.sendWriteCmd(target, [CMD_SAVE_I2C_ADDR]);
                pause(100);
                if (!this.probeWireAddress(target)) {
                    pause(50);
                    if (!this.probeWireAddress(target)) {
                        return false;
                    }
                }
            }
            return true;
        }

        /**
         * Restores the sensor's hardware I2C address in STM32 flash back to factory default 42 (0x2A).
         */
        public restoreFactoryAddress(): boolean {
            return this.changeHardwareAddress(OCTOLINER_I2C_ADDR, true);
        }

        /**
         * Initializes sensor hardware: migrates factory address (42/66) once to EV3-safe 82 (0x52) so
         * EV3 d_iic.c (0x01..0x50 8-byte scan) can never lock STM32 in SCL_LOW, then configures PWM/IR/sensitivity.
         */
        private initHardware() {
            this._digitalInputReady = false;
            this._whiteRef = -1;
            this._blackRef = -1;
            if (this._wireAddress === OCTOLINER_I2C_ADDR || this._wireAddress === 66) {
                if (this.changeHardwareAddress(OCTOLINER_EV3_SAFE_ADDR, true)) {
                    control.dmesg(`Octoliner migrated to EV3-safe addr ${this._wireAddress} on port ${this.port()}`);
                }
            }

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

            this._bus.init();
            const now = control.millis();
            if (this._initAttemptTime !== 0 && (now - this._initAttemptTime) < 300) {
                return;
            }
            this._initAttemptTime = now;

            control.dmesg(`Octoliner ensureInit on port ${this.port()}`);
            this.quickConnect(true);
        }

        /**
         * Sets sensor sensitivity (0 to 255). Default is 208.
         * Higher values increase sensor response to reflected IR light.
         * @param value sensitivity level from 0 to 255, eg: 208
         */
        //% blockId=octoliner_set_sensitivity
        //% block="set $this sensitivity to $value"
        //% weight=20
        //% subcategory="Amperka"
        //% group="Configuration"
        //% value.defl=208
        //% value.min=0 value.max=255
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns=4
        //% this.fieldOptions.width=300
        //% help=github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/set-sensitivity
        public setSensitivity(value: number) {
            this.ensureInit();
            this._sensitivity = Math.max(0, Math.min(255, value));
            this._whiteRef = -1;
            this._blackRef = -1;
            // Map 0..255 to 16-bit 0..65535: (val << 8) | val
            const val16 = (this._sensitivity << 8) | this._sensitivity;
            // ANALOG_WRITE command (0x0B): [command, pin(0), msb, lsb]
            this.sendWriteCmd(this._wireAddress, [CMD_ANALOG_WRITE, 0, (val16 >> 8) & 0xFF, val16 & 0xFF]);
        }

        /**
         * Turns the IR illumination LEDs on or off (Pin 9, works identically on Octoliner v1 and v2).
         * Turning IR light off saves ~60-80 mA when the sensor is idle.
         * @param on true to turn IR light ON, false to turn OFF, eg: true
         */
        //% blockId=octoliner_set_ir_light
        //% block="set $this IR light $on"
        //% weight=15
        //% subcategory="Amperka"
        //% group="Configuration"
        //% on.shadow=toggleOnOff
        //% on.defl=true
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns=4
        //% this.fieldOptions.width=300
        //% help=github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/set-ir-light
        public setIRLight(on: boolean) {
            this.ensureInit();
            this._whiteRef = -1;
            this._blackRef = -1;
            this.sendWriteCmd(this._wireAddress, [on ? CMD_DIGITAL_WRITE_HIGH : CMD_DIGITAL_WRITE_LOW, 0x02, 0x00]);
        }

        /**
         * Sets custom 7-bit I2C address for the sensor (default is 42).
         * @param address 7-bit I2C address (1 to 127), eg: 42
         */
        //% blockId=octoliner_set_address
        //% block="set $this I2C address to $address"
        //% weight=10
        //% subcategory="Amperka"
        //% group="Configuration"
        //% address.defl=42
        //% address.min=1 address.max=127
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns=4
        //% this.fieldOptions.width=300
        //% help=github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/set-address
        public setAddress(address: number) {
            this._address = address & 0x7F;
            this._wireAddress = this._address;
            this._initialized = false;
            this._digitalInputReady = false;
            this._whiteRef = -1;
            this._blackRef = -1;
        }

        /**
         * Returns the currently configured sensitivity (0 to 255).
         */
        public sensitivity(): number {
            return this._sensitivity;
        }

        /**
         * Sets the raw wire address directly and marks hardware for re-init.
         * @param wireAddr address (0 to 255)
         */
        public setWireAddress(wireAddr: number) {
            this._wireAddress = wireAddr & 0xFF;
            this._address = this._wireAddress;
            this._initialized = false;
            this._digitalInputReady = false;
            this._whiteRef = -1;
            this._blackRef = -1;
        }

        /**
         * Probes EV3-safe (82 / 0x52) and factory (42 / 0x2A, 66 / 0x42) Octoliner addresses without scanning 1..127.
         * Returns the responding address or -1 if none found.
         */
        public quickConnect(forceWake: boolean = true): number {
            if (!this._bus.init()) return -1;
            const cur = this._wireAddress & 0x7F;
            const quickAddrs = [cur, OCTOLINER_EV3_SAFE_ADDR, OCTOLINER_I2C_ADDR, 66];
            const freqs = [100, 80, 65, 50, 40, 33, 25, 20, 10];
            for (let fi = 0; fi < freqs.length; fi++) {
                this._bus.setFrequency(freqs[fi]);
                for (let pass = 0; pass < 2; pass++) {
                    for (let i = 0; i < quickAddrs.length; i++) {
                        const wire = quickAddrs[i];
                        let dup = false;
                        for (let j = 0; j < i; j++) {
                            if (quickAddrs[j] === wire) {
                                dup = true;
                                break;
                            }
                        }
                        if (dup) continue;
                        if (this.probeWireAddress(wire)) {
                            this._wireAddress = wire;
                            this._address = wire;
                            this.initHardware();
                            return this._address;
                        }
                    }
                    if (pass === 0 && forceWake && fi === 0) {
                        pause(25);
                    }
                }
            }
            this._bus.setFrequency(100);
            return -1;
        }

        /**
         * Scans I2C addresses 1..127 on this port and returns the first responding address, or -1 if none found.
         */
        //% blockId=octoliner_scan_address
        //% block="$this scan I2C address"
        //% weight=5
        //% subcategory="Amperka"
        //% group="Configuration"
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns=4
        //% this.fieldOptions.width=300
        //% help=github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/scan-address
        public scanAddress(): number {
            control.dmesg(`Octoliner scanning I2C addresses on port ${this.port()}`);

            const quick = this.quickConnect(true);
            if (quick > 0) return quick;

            // Scan all 7-bit addresses (1..127)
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
         * Returns diagnostic string showing wire address, ok/nack counts, FastI2c duration (us), and raw bytes.
         */
        public debugInfo(): string {
            const st = this._bus.getStats();
            if (this._initialized) {
                return `W:${this._wireAddress} ${this._okCount}/${this._nackCount} ${st.lastDurationUs}us [${this._lastBytes[0]},${this._lastBytes[1]}]`;
            }
            return `W:${this._wireAddress} NO s:${this._lastStatus} r:${this._lastIoctlResult} [${this._lastBytes[0]},${this._lastBytes[1]}]`;
        }

        /**
         * Raw FastI2cBus probe. Pass cmd1 < 0 for 0-argument commands.
         * Returns "b0,b1,b2,b3" on ACK, or diagnostic code ("NACK_W", "NACK_R", "NO_MEM", "ERR").
         */
        public rawProbe(wireAddr: number, cmd0: number = 0x0C, cmd1: number = 4, forceWake: boolean = true): string {
            if (!this._bus.init()) return "NO_MEM";
            this._lastStatus = 0;
            let wrBuf: Buffer;
            if (cmd1 < 0) {
                this._cmd1[0] = cmd0 & 0xFF;
                wrBuf = this._cmd1;
            } else {
                this._cmd2[0] = cmd0 & 0xFF;
                this._cmd2[1] = cmd1 & 0xFF;
                wrBuf = this._cmd2;
            }
            if (!this.fastTransfer(wireAddr, wrBuf, this._rd4)) {
                if (this._lastStatus === 0x10) return "NACK_W";
                if (this._lastStatus === 0x20) return "NACK_R";
                if (this._lastIoctlResult === -3) return "NO_MEM";
                return "ERR";
            }
            return `${this._rd4[0]},${this._rd4[1]},${this._rd4[2]},${this._rd4[3]}`;
        }

        /**
         * Returns the last transaction result code (0 = OK, -1 = NACK, -2 = read timeout, -3 = unavailable).
         */
        public lastIoctlResult(): number {
            return this._lastIoctlResult;
        }

        /**
         * Direct hardware initialization attempt via FastI2cBus.
         * If the device ACKs, the red PWM LED lights up!
         * @param wireAddr 7-bit address (default is current _wireAddress)
         */
        public testLed(wireAddr: number = -1) {
            const addr = wireAddr < 0 ? this._wireAddress : wireAddr;
            this._bus.init();
            this.configureHardware(addr);
        }

        /**
         * Reads the raw analog value from a single channel (0 to 4095).
         * Darker surfaces reflect less IR light and produce higher values.
         * @param channel channel index from 0 to 7, eg: OctolinerChannel.Channel0
         */
        //% blockId=octoliner_read_channel
        //% block="$this channel $channel value"
        //% weight=50
        //% subcategory="Amperka"
        //% group="Channels"
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns=4
        //% this.fieldOptions.width=300
        //% help=github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/read-channel
        public readChannel(channel: OctolinerChannel): number {
            this.ensureInit();
            this._digitalInputReady = false;
            const ch = channel & 7;
            const pin = PIN_MAP[ch];

            this._cmd2[0] = CMD_ANALOG_READ;
            this._cmd2[1] = pin;

            let valid = false;
            for (let attempt = 0; attempt < 2; attempt++) {
                if (this.fastTransfer(this._wireAddress, this._cmd2, this._rd2) && !this.isNackBytes(this._rd2[0], this._rd2[1])) {
                    valid = true;
                    break;
                }
                pause(1);
            }

            if (!valid) {
                this._nackCount++;
                this._failCount++;
                if (this._failCount > 10) {
                    this._initialized = false;
                    this._digitalInputReady = false;
                    this._failCount = 0;
                }
                this._lastValues[ch] = -1;
                return -1;
            }

            this._okCount++;
            this._failCount = 0;
            // On STM32 GpioExpander::read16Bit sends MSB first, LSB second. ADC is 12-bit (0..4095).
            const val = (this._rd2[0] << 8) | this._rd2[1];
            const clamped = Math.min(4095, Math.max(0, val));
            this._lastValues[ch] = clamped;
            return clamped;
        }

        /**
         * Returns cached values from the latest readAllChannels() / readBitmask() /
         * digitalBitmask() / linePosition() call without triggering extra I2C reads.
         */
        public lastChannels(): number[] {
            return this._lastValues.slice();
        }

        /**
         * Returns cached 8-bit line mask from the latest bitmask/position read (-1 if last read failed).
         */
        public lastBitmask(): number {
            return this._lastMask;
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

        private positionFromMask(mask: number): number {
            if (mask <= 0) {
                // Line lost: maintain the last detected side
                return this._lastPosition >= 0 ? 100 : -100;
            }

            let weightedSum = 0;
            let count = 0;

            // On the Amperka Octoliner board (sensors facing down), channels 0..7 are ordered RIGHT-to-LEFT:
            // channel 7 (bit 0) = far left (-3.5 -> -100), channel 0 (bit 7) = far right (+3.5 -> +100).
            // Matches official Amperka Octoliner::mapPatternToLine (-1.0 left .. +1.0 right).
            for (let i = 0; i < 8; i++) {
                if ((mask & (1 << (7 - i))) !== 0) {
                    weightedSum += (3.5 - i);
                    count++;
                }
            }

            if (count === 0) {
                return this._lastPosition >= 0 ? 100 : -100;
            }

            // Scale to -100 .. +100
            const pos = Math.round((weightedSum / (count * 3.5)) * 100);
            this._lastPosition = pos;
            return pos;
        }

        /**
         * Reads all 8 line sensors in a SINGLE hardware I2C transaction via FastI2cBus
         * and STM32 CMD_DIGITAL_READ (0x08). Returns 0..255 mask (bit 7 = ch 0 .. bit 0 = ch 7),
         * or -1 on I2C failure. Tune black/white switching level via setSensitivity().
         */
        private readDigitalBitmaskRaw(): number {
            this.ensureInit();
            this.ensureDigitalInputMode();

            this._cmd1[0] = CMD_DIGITAL_READ;

            let valid = false;
            for (let attempt = 0; attempt < 2; attempt++) {
                if (this.fastTransfer(this._wireAddress, this._cmd1, this._rd2) && this.isValidDigitalPort(this._rd2[0])) {
                    valid = true;
                    break;
                }
                pause(1);
            }

            if (!valid) {
                this._nackCount++;
                this._failCount++;
                this._digitalInputReady = false;
                if (this._failCount > 10) {
                    this._initialized = false;
                    this._failCount = 0;
                }
                this._lastMask = -1;
                for (let i = 0; i < 8; i++) {
                    this._lastValues[i] = -1;
                }
                return -1;
            }

            this._okCount++;
            this._failCount = 0;
            const rawPort = ((this._rd2[0] << 8) | this._rd2[1]) & 0x03FF;
            let mask = 0;
            for (let i = 0; i < 8; i++) {
                const isBlack = ((rawPort >> PIN_MAP[i]) & 1) !== 0;
                mask = (mask << 1) | (isBlack ? 1 : 0);
                this._lastValues[i] = isBlack ? 4095 : 0;
            }
            this._lastMask = mask;
            return mask;
        }

        /**
         * Digital 8-bit binary pattern read using a single STM32 DIGITAL_READ (0x08) transaction (~0.9 ms).
         * Bit 7 corresponds to channel 0 (far right), bit 0 corresponds to channel 7 (far left).
         * Adjust the switching threshold with setSensitivity().
         */
        //% blockId=octoliner_digital_bitmask
        //% block="$this digital binary pattern"
        //% weight=55
        //% subcategory="Amperka"
        //% group="Line"
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns=4
        //% this.fieldOptions.width=300
        //% help=github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/digital-bitmask
        public digitalBitmask(): number {
            const mask = this.readDigitalBitmaskRaw();
            return mask < 0 ? 0 : mask;
        }

        /**
         * Classifies 8 raw 12-bit analog readings (0..4095) into:
         *  -1 = no valid channels (_lastMask = -1)
         *   0 = all white / line lost (_lastMask = 0x00)
         *   1 = line detected (_lastMask = dynamic binary mask, _anlgMin/_anlgSpread populated)
         *   2 = all black / intersection or lifted sensor (_lastMask = 0xFF)
         *
         * Tracks white/black surface references smoothly during real contrast frames so
         * uneven white backgrounds (shadow/tilt) and high-spread all-black intersections
         * are both classified accurately without manual calibration.
         */
        private classifyAnalog(vals: number[]): number {
            let minVal = 4095;
            let maxVal = 0;
            let sumVal = 0;
            let validCount = 0;

            for (let i = 0; i < 8; i++) {
                if (vals[i] >= 0) {
                    validCount++;
                    sumVal += vals[i];
                    if (vals[i] < minVal) minVal = vals[i];
                    if (vals[i] > maxVal) maxVal = vals[i];
                }
            }

            if (validCount === 0) {
                this._lastMask = -1;
                return -1;
            }

            const spread = maxVal - minVal;
            const avg = sumVal / validCount;

            const wRef = this._whiteRef >= 0 ? this._whiteRef : 400;
            const bRef = this._blackRef >= 0 ? this._blackRef : 2800;
            const refSpan = Math.max(600, bRef - wRef);
            const refMid = wRef + (refSpan >> 1);
            const minContrast = Math.max(350, Math.idiv(refSpan, 8));

            // Every sensor is above the white/black midpoint -> all black (intersection / lifted)
            if (minVal >= refMid) {
                this._lastMask = 0xFF;
                return 2;
            }

            // Every sensor is below midpoint and contrast is below noise floor -> all white (line lost)
            if (maxVal < refMid && spread < minContrast) {
                this._lastMask = 0;
                return 0;
            }

            // General uniform low-contrast surface
            if (spread < minContrast) {
                if (avg >= refMid) {
                    this._lastMask = 0xFF;
                    return 2;
                }
                this._lastMask = 0;
                return 0;
            }

            // Real line contrast detected: adapt white/black references smoothly
            if (spread >= 600 && minVal < refMid) {
                if (this._whiteRef < 0) {
                    this._whiteRef = minVal;
                    this._blackRef = maxVal;
                } else {
                    this._whiteRef = Math.round((this._whiteRef * 7 + minVal) / 8);
                    this._blackRef = Math.round((this._blackRef * 7 + maxVal) / 8);
                }
            }

            // Compute dynamic binary mask (bit 7 = ch 0 far right .. bit 0 = ch 7 far left)
            const threshold = minVal + (spread >> 1);
            let mask = 0;
            for (let i = 0; i < 8; i++) {
                mask = (mask << 1) | (vals[i] > threshold ? 1 : 0);
            }
            this._lastMask = mask;
            this._anlgMin = minVal;
            this._anlgSpread = spread;
            return 1;
        }

        /**
         * Returns an 8-bit binary pattern representing the line state (1 = black/line, 0 = white/background).
         * Bit 7 corresponds to channel 0 (far right), bit 0 corresponds to channel 7 (far left).
         */
        //% blockId=octoliner_read_bitmask
        //% block="$this binary pattern"
        //% weight=60
        //% subcategory="Amperka"
        //% group="Line"
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns=4
        //% this.fieldOptions.width=300
        //% help=github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/read-bitmask
        public readBitmask(): number {
            const vals = this.readAllChannels();
            const state = this.classifyAnalog(vals);
            if (state < 0) return 0;
            return this._lastMask;
        }

        /**
         * Smooth analog weighted center-of-gravity line position (-100 left .. +100 right)
         * computed directly from all 8 12-bit ADC channels (0..4095).
         */
        private readSmoothAnalogPosition(): number {
            const vals = this.readAllChannels();
            const state = this.classifyAnalog(vals);

            if (state <= 0) {
                return this._lastPosition >= 0 ? 100 : -100;
            }
            if (state === 2) {
                this._lastPosition = 0;
                return 0;
            }

            // Subtract 25% deadband above minVal so uneven white background adds zero pull
            const floor = this._anlgMin + (this._anlgSpread >> 2);
            let weightedSum = 0;
            let totalWeight = 0;
            // Channel 7 = far left (-3.5 -> -100), channel 0 = far right (+3.5 -> +100)
            for (let i = 0; i < 8; i++) {
                if (vals[i] > floor) {
                    const w = vals[i] - floor;
                    weightedSum += w * (3.5 - i);
                    totalWeight += w;
                }
            }

            if (totalWeight <= 0) {
                return this._lastPosition >= 0 ? 100 : -100;
            }

            const rawPos = Math.round((weightedSum / (totalWeight * 3.5)) * 100);
            const pos = Math.max(-100, Math.min(100, rawPos));
            this._lastPosition = pos;
            return pos;
        }

        /**
         * Returns line position relative to sensor center, from -100 (far left) to +100 (far right).
         * 0 means line is directly centered. If line is completely lost, returns the last known side (-100 or +100).
         * @param mode reading mode: Digital (single digital read) or Analog (smooth weighted 12-bit CoG), eg: OctolinerMode.Digital
         */
        //% blockId=octoliner_line_position
        //% block="$this line position $mode"
        //% weight=100
        //% subcategory="Amperka"
        //% group="Line"
        //% mode.defl=OctolinerMode.Digital
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns=4
        //% this.fieldOptions.width=300
        //% help=github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/line-position
        public linePosition(mode: OctolinerMode = OctolinerMode.Digital): number {
            if (mode === OctolinerMode.Analog) {
                return this.readSmoothAnalogPosition();
            }
            const mask = this.readDigitalBitmaskRaw();
            return this.positionFromMask(mask);
        }

        /**
         * Checks whether the sensor detects a line.
         */
        //% blockId=octoliner_is_on_line
        //% block="$this sees line"
        //% weight=80
        //% subcategory="Amperka"
        //% group="Line"
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns=4
        //% this.fieldOptions.width=300
        //% help=github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/is-on-line
        public isOnLine(): boolean {
            return this.readBitmask() !== 0;
        }

        /**
         * Checks whether the sensor detects an intersection (all 8 channels detect line).
         */
        //% blockId=octoliner_is_intersection
        //% block="$this sees intersection"
        //% weight=70
        //% subcategory="Amperka"
        //% group="Line"
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns=4
        //% this.fieldOptions.width=300
        //% help=github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/is-intersection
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
