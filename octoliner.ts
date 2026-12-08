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

//% block="Octoliner"
//% color="#008080"
//% weight=65
//% icon="\uf06e" 
//% groups='["Line", "Channels", "Configuration"]'
namespace sensors {

    const OCTOLINER_I2C_ADDR = 42; // Factory 7-bit I2C address (0x2A)
    const OCTOLINER_EV3_SAFE_ADDR = 82; // EV3-safe 7-bit I2C address (0x52, outside EV3 d_iic.c 0x01..0x50 autodetect!)
    const PIN_MAP = [4, 5, 6, 8, 7, 3, 2, 1]; // ADC pin mapping for channels 0..7 on STM32 MCU

    // Amperka GpioExpander / Octoliner I2C commands (i2cioCommands.h)
    const CMD_UID = 0x00;
    const CMD_RESET_SLAVE = 0x01;
    const CMD_CHANGE_I2C_ADDR = 0x02;
    const CMD_SAVE_I2C_ADDR = 0x03;
    const CMD_PORT_MODE_INPUT = 0x04;
    const CMD_PORT_MODE_OUTPUT = 0x07;
    const CMD_DIGITAL_READ = 0x08;
    const CMD_DIGITAL_WRITE_HIGH = 0x09;
    const CMD_ANALOG_WRITE = 0x0B;
    const CMD_ANALOG_READ = 0x0C;
    const CMD_PWM_FREQ = 0x0D;
    const CMD_SAY_SLOT = 0x11;

    // Virtual port bitmask for Octoliner's 8 sensor pins (pins 1..8 = 0x01FE).
    // Leaves Pin 0 (PWM sensitivity) and Pin 9 (IR LEDs) untouched.
    const SENSOR_PINS_MASK_HI = 0x01;
    const SENSOR_PINS_MASK_LO = 0xFE;

    // EV3 kernel compatibility constants:
    // Uses per-port /dev/lms_tst_pin (TST_PIN_WRITE / TST_PIN_READ) WITHOUT TST_PIN_ON or /dev/mem,
    // keeping TestMode == 0 so NXT analog sensors, EV3 sensors, motor encoders, and power rails stay untouched.
    // Per-port IIC_SET_CONN stops d_iic.c 8-byte autodetect (which locks STM32 in TXIS) ONLY on Octoliner's port.
    const ANALOG_OFF_IN_DCM = 5156;
    const ANALOG_OFF_IN_CONN = 5160;
    const ANALOG_MMAP_SIZE = 5172;

    const TST_PIN_READ = 0xc00b7403;
    const TST_PIN_WRITE = 0xc00b7404;
    const IIC_SET_CONN = 0xc00c6902;

    const PIN_CHAR_LOW = 48; // '0'
    const PIN_CHAR_HIGH = 49; // '1'
    const PIN_CHAR_FLOAT = 120; // 'x'

    let _tstInitTried = false;
    let _tstReady = false;
    let _analogMM: MMap = null;
    let _tstMM: MMap = null;
    let _i2cConnMM: MMap = null;
    let _claimedPorts: boolean[] = [false, false, false, false];
    let _portLastConn: number[] = [-1, -1, -1, -1];
    let _portQuietUntil: number[] = [0, 0, 0, 0];
    let _portLastQuietCall: number[] = [0, 0, 0, 0];
    let _tstInitMsg = "INIT";

    function disableKernelI2cForPort(port: number) {
        if (!_i2cConnMM) return;
        const devcon = control.createBuffer(12);
        for (let p = 0; p < 4; p++) {
            if (p === port || _claimedPorts[p]) {
                // Stop d_iic.c ONLY on claimed Octoliner port(s)
                devcon.setNumber(NumberFormat.UInt8LE, p, 0);
                devcon.setNumber(NumberFormat.UInt8LE, 4 + p, 0);
                devcon.setNumber(NumberFormat.UInt8LE, 8 + p, 0);
            } else if (_analogMM) {
                devcon.setNumber(NumberFormat.UInt8LE, p, _analogMM.getNumber(NumberFormat.UInt8LE, ANALOG_OFF_IN_CONN + p));
                devcon.setNumber(NumberFormat.UInt8LE, 4 + p, _analogMM.getNumber(NumberFormat.UInt8LE, ANALOG_OFF_IN_DCM + p));
                devcon.setNumber(NumberFormat.UInt8LE, 8 + p, 0);
            }
        }
        _i2cConnMM.ioctl(IIC_SET_CONN, devcon);
    }

    function ensurePortQuiet(port: number, force: boolean) {
        if (!_tstReady || port < 0 || port >= 4) return;
        const conn = _analogMM ? _analogMM.getNumber(NumberFormat.UInt8LE, ANALOG_OFF_IN_CONN + port) : -1;
        const now = control.millis();
        const firstClaim = !_claimedPorts[port];
        _claimedPorts[port] = true;

        const connChanged = conn !== _portLastConn[port];
        if (connChanged) {
            _portLastConn[port] = conn;
            if (conn === 120) {
                // lms2012 c_input.c wakes d_iic.c (~10-50ms after InConn becomes 120),
                // and d_iic scans 0x01..0x50 across ~1.5s. Suppress it across that window.
                _portQuietUntil[port] = now + 1500;
            }
        }

        if (force || firstClaim || connChanged) {
            disableKernelI2cForPort(port);
            _portLastQuietCall[port] = now;
            if (firstClaim) {
                if (_portQuietUntil[port] < now + 1500) {
                    _portQuietUntil[port] = now + 1500;
                }
                // Let d_iic.c finish any active ~10ms FIQ transfer and run IicPortDisable on first claim
                pause(12);
            } else if (conn === 120 && force) {
                pause(4);
            }
            return;
        }

        if (conn === 120 && now < _portQuietUntil[port] && (now - _portLastQuietCall[port]) >= 50) {
            disableKernelI2cForPort(port);
            _portLastQuietCall[port] = now;
        }
    }

    function releaseClaimedPort(port: number) {
        if (port < 0 || port >= 4) return;
        _claimedPorts[port] = false;
        _portLastConn[port] = -1;
        _portQuietUntil[port] = 0;
    }

    function ensureBusBackend(port: number, claimPort: boolean, forceQuiet: boolean = false): boolean {
        if (!_tstInitTried) {
            _tstInitTried = true;
            _analogMM = control.mmap("/dev/lms_analog", ANALOG_MMAP_SIZE, 0);
            _i2cConnMM = control.mmap("/dev/lms_iic", 0, 0);
            _tstMM = control.mmap("/dev/lms_tst_pin", 0, 0);

            if (!_tstMM) {
                _tstInitMsg = "NO TST";
                return false;
            }
            _tstReady = true;
            _tstInitMsg = "TST:SAFE";
        }

        if (_tstReady && claimPort) {
            ensurePortQuiet(port, forceQuiet);
        }
        return _tstReady;
    }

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
        private _initAttemptTime: number;
        private _lastBytes: number[];
        private _lastIoctlResult: number;
        private _lastStatus: number;
        private _wrBuf: Buffer;
        private _rdBuf: Buffer;
        private _sclOut: boolean;
        private _sdaOut: boolean;
        private _lastScl: number;
        private _lastSda: number;
        private _busSynced: boolean;
        private _spinAcc: number;
        private _lastValues: number[];
        private _digitalInputReady: boolean;
        private _lastMask: number;

        constructor(port: number) {
            super(port);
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
            this._wrBuf = control.createBuffer(11);
            this._wrBuf.setNumber(NumberFormat.UInt8LE, 0, this._port);
            this._wrBuf.setNumber(NumberFormat.UInt8LE, 1, 5);
            this._wrBuf.setNumber(NumberFormat.UInt8LE, 2, PIN_CHAR_LOW); // Pin 1: 0 (no 9V)
            this._wrBuf.setNumber(NumberFormat.UInt8LE, 3, PIN_CHAR_FLOAT); // Pin 2: float
            this._wrBuf.setNumber(NumberFormat.UInt8LE, 4, PIN_CHAR_FLOAT); // Pin 5: SCL
            this._wrBuf.setNumber(NumberFormat.UInt8LE, 5, PIN_CHAR_FLOAT); // Pin 6: SDA
            this._wrBuf.setNumber(NumberFormat.UInt8LE, 6, PIN_CHAR_HIGH); // Buf disable: HIGH (off)
            this._rdBuf = control.createBuffer(11);
            this._rdBuf.setNumber(NumberFormat.UInt8LE, 0, this._port);
            this._rdBuf.setNumber(NumberFormat.UInt8LE, 1, 6); // Lng-- reads 5 pins into [2..6]
            this._sclOut = true;
            this._sdaOut = true;
            this._lastScl = 1;
            this._lastSda = 0;
            this._busSynced = false;
            this._spinAcc = 0;
            this._lastValues = [-1, -1, -1, -1, -1, -1, -1, -1];
            this._digitalInputReady = false;
            this._lastMask = -1;
            // Do NOT call _setMode(0): that invokes setI2cMode() and wakes d_iic 8-byte autodetect!
            this.realMode = 0;
            this.mode = 0;
        }

        _deviceType() {
            return DAL.DEVICE_TYPE_IIC_UNKNOWN;
        }

        _activated() {
            // Keep d_iic inactive when using TST_PIN open-drain I2C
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
         * Ensures /dev/mem GPIO (or /dev/lms_tst_pin fallback) is ready and kernel d_iic is idle on this port.
         */
        private wakeDriver(force: boolean = false) {
            if (!ensureBusBackend(this._port, true, force)) return;
            this.ensureBufDisabled();
        }

        private ensureBufDisabled() {
            if (!_tstReady || !_tstMM) return;
            this._wrBuf.setNumber(NumberFormat.UInt8LE, 4, PIN_CHAR_FLOAT);
            this._wrBuf.setNumber(NumberFormat.UInt8LE, 5, PIN_CHAR_FLOAT);
            _tstMM.ioctl(TST_PIN_WRITE, this._wrBuf);
            this._sclOut = true;
            this._sdaOut = true;
            this._busSynced = true;
        }

        private busyDelay() {
            let acc = 0;
            for (let i = 0; i < 4; i++) {
                acc += i;
            }
            this._spinAcc = acc;
        }

        private writeBusPins(sclHigh: boolean, sdaHigh: boolean, force: boolean = false) {
            if (!force && this._busSynced && this._sclOut === sclHigh && this._sdaOut === sdaHigh) {
                return;
            }
            this._sclOut = sclHigh;
            this._sdaOut = sdaHigh;
            this._busSynced = true;
            this._wrBuf.setNumber(NumberFormat.UInt8LE, 4, sclHigh ? PIN_CHAR_FLOAT : PIN_CHAR_LOW); // Pin 5: SCL
            this._wrBuf.setNumber(NumberFormat.UInt8LE, 5, sdaHigh ? PIN_CHAR_FLOAT : PIN_CHAR_LOW); // Pin 6: SDA
            _tstMM.ioctl(TST_PIN_WRITE, this._wrBuf);
        }

        private readBusPins() {
            this._rdBuf.setNumber(NumberFormat.UInt8LE, 0, this._port);
            this._rdBuf.setNumber(NumberFormat.UInt8LE, 1, 6);
            _tstMM.ioctl(TST_PIN_READ, this._rdBuf);
            this._lastScl = this._rdBuf.getNumber(NumberFormat.UInt8LE, 4) === PIN_CHAR_HIGH ? 1 : 0;
            this._lastSda = this._rdBuf.getNumber(NumberFormat.UInt8LE, 5) === PIN_CHAR_HIGH ? 1 : 0;
        }

        /**
         * Returns EV3 kernel AnalogOff.InConn value for this port (120=IIC, 119=NXT analog, 122=UART, 126=NONE, -1=unavailable).
         */
        public analogConn(): number {
            ensureBusBackend(this._port, false);
            if (!_analogMM) return -1;
            const conn = _analogMM.getNumber(NumberFormat.UInt8LE, ANALOG_OFF_IN_CONN + this._port);
            if (conn === 126 || conn === 118 || conn === 119 || conn === 121 || conn === 122) {
                releaseClaimedPort(this._port);
            }
            return conn;
        }

        /**
         * Returns current [SCL,SDA] pin levels as "scl,sda" (e.g. "1,1" connected idle, "1,0" empty, "0,1" SCL stuck low).
         */
        public busPins(): string {
            if (!ensureBusBackend(this._port, false)) return "?,?";
            if (!_claimedPorts[this._port]) {
                // Passive read without claiming or altering direction of un-claimed ports
                this.readBusPins();
                return `${this._lastScl},${this._lastSda}`;
            }
            if (!ensureBusBackend(this._port, true)) return "?,?";
            this.ensureBufDisabled();
            this.busyDelay();
            this.readBusPins();
            return `${this._lastScl},${this._lastSda}`;
        }

        /**
         * Returns bus backend initialization status string for diagnostics ("MEM:OK" or "TST:OK(...)").
         */
        public tstStatus(): string {
            ensureBusBackend(this._port, false);
            return _tstInitMsg;
        }

        /**
         * Releases SCL open-drain and waits until STM32 stops clock-stretching (SCL reads HIGH).
         */
        private waitSclHigh(): boolean {
            this.writeBusPins(true, this._sdaOut);
            this.busyDelay();
            this.readBusPins();
            if (this._lastScl === 1) return true;
            for (let i = 0; i < 40; i++) {
                this.busyDelay();
                this.readBusPins();
                if (this._lastScl === 1) return true;
            }
            for (let ms = 0; ms < 25; ms++) {
                pause(1);
                this.readBusPins();
                if (this._lastScl === 1) return true;
            }
            this._lastStatus = 0xE1; // SCL stretched/stuck LOW
            return false;
        }

        private i2cCleanStop(): void {
            this.writeBusPins(false, true);
            this.busyDelay();
            this.writeBusPins(false, false);
            this.busyDelay();
            this.writeBusPins(true, false);
            this.waitSclHigh();
            this.busyDelay();
            this.writeBusPins(true, true);
            this.waitSclHigh();
            this.busyDelay();
        }

        private drainSlaveTx(addr7: number): void {
            if (!this.i2cStart()) {
                this.i2cCleanStop();
                return;
            }
            const readHdr = ((addr7 & 0x7F) << 1) | 1;
            for (let bit = 7; bit >= 0; bit--) {
                const outHigh = ((readHdr >> bit) & 1) !== 0;
                this.writeBusPins(false, outHigh);
                this.busyDelay();
                this.writeBusPins(true, outHigh);
                this.waitSclHigh();
                this.busyDelay();
                this.writeBusPins(false, outHigh);
            }
            this.writeBusPins(false, true);
            this.busyDelay();
            this.writeBusPins(true, true);
            const ackScl = this.waitSclHigh();
            this.busyDelay();
            const acked = ackScl && this._lastSda === 0;
            this.writeBusPins(false, true);
            this.busyDelay();

            if (acked) {
                for (let b = 0; b < 4; b++) {
                    for (let bit = 0; bit < 8; bit++) {
                        this.writeBusPins(false, true);
                        this.busyDelay();
                        this.writeBusPins(true, true);
                        this.waitSclHigh();
                        this.busyDelay();
                        this.writeBusPins(false, true);
                    }
                    const nack = b === 3;
                    this.writeBusPins(false, nack);
                    this.busyDelay();
                    this.writeBusPins(true, nack);
                    this.waitSclHigh();
                    this.busyDelay();
                    this.writeBusPins(false, nack);
                    this.busyDelay();
                }
            }
            this.i2cCleanStop();
        }

        public recoverBus(wireAddr: number = -1): boolean {
            this.wakeDriver(true);
            if (!_tstReady) return false;

            this.writeBusPins(false, true);
            this.busyDelay();
            let cleanHigh = 0;
            let sclFailCount = 0;
            for (let i = 0; i < 36; i++) {
                this.writeBusPins(false, true);
                this.busyDelay();
                this.writeBusPins(true, true);
                const sclHigh = this.waitSclHigh();
                this.busyDelay();
                if (!sclHigh) {
                    sclFailCount++;
                    if (sclFailCount >= 3) break;
                } else {
                    sclFailCount = 0;
                }
                if (sclHigh && this._lastSda === 1) {
                    cleanHigh++;
                    if (cleanHigh >= 9) break;
                } else {
                    cleanHigh = 0;
                }
            }
            this.i2cCleanStop();

            if (this._lastSda === 1) {
                const targetAddr = (wireAddr < 0 ? this._wireAddress : wireAddr) & 0x7F;
                this.drainSlaveTx(targetAddr);
            }

            pause(6);
            this.writeBusPins(true, true);
            const finalScl = this.waitSclHigh();
            this._busSynced = finalScl && this._lastSda === 1;
            return this._busSynced;
        }

        private i2cStart(): boolean {
            this.writeBusPins(true, true);
            if (!this.waitSclHigh()) {
                this._busSynced = false;
                return false;
            }
            if (this._lastSda === 0) {
                this._lastStatus = 0xE2; // SDA LOW at idle (empty port or stuck slave)
                this._busSynced = false;
                return false;
            }
            // START: SDA falls while SCL is HIGH
            this.writeBusPins(true, false);
            this.busyDelay();
            this.writeBusPins(false, false);
            this.busyDelay();
            return true;
        }

        private i2cStop() {
            if (this._sclOut) {
                this.writeBusPins(false, this._sdaOut);
                this.busyDelay();
            }
            this.writeBusPins(false, false);
            this.busyDelay();
            if (this.waitSclHigh()) {
                // STOP: SDA rises while SCL is HIGH
                this.writeBusPins(true, true);
                this.busyDelay();
            } else {
                this.writeBusPins(true, true, true);
            }
        }

        private i2cWriteByte(byte: number): boolean {
            for (let bit = 7; bit >= 0; bit--) {
                const sdaHigh = ((byte >> bit) & 1) !== 0;
                this.writeBusPins(false, sdaHigh);
                if (bit === 7) {
                    if (!this.waitSclHigh()) return false;
                } else {
                    this.writeBusPins(true, sdaHigh);
                }
                this.writeBusPins(false, sdaHigh);
            }
            // Release SDA so slave can pull it LOW for ACK
            this.writeBusPins(false, true);
            if (!this.waitSclHigh()) return false;
            const ack = this._lastSda === 0;
            this.writeBusPins(false, true);
            return ack;
        }

        private i2cReadByte(sendAck: boolean, skipDataRead: boolean = false): number {
            if (!this._sdaOut) {
                this.writeBusPins(false, true);
            }
            let val = 0;
            for (let bit = 7; bit >= 0; bit--) {
                if (!skipDataRead || bit === 7) {
                    if (!this.waitSclHigh()) return -1;
                    val = (val << 1) | this._lastSda;
                } else {
                    this.writeBusPins(true, true);
                }
                this.writeBusPins(false, true);
            }
            // Send ACK (0) or NACK (1)
            const ackPinHigh = !sendAck;
            this.writeBusPins(false, ackPinHigh);
            if (!this.waitSclHigh()) return -1;
            this.writeBusPins(false, ackPinHigh);
            if (sendAck) {
                this.writeBusPins(false, true);
            }
            return val;
        }

        /**
         * Open-drain bit-bang I2C transaction over /dev/lms_tst_pin:
         * - Write phase ends in a real STOP condition so STM32 triggers STOPF -> prepareAnswer().
         * - Read phase clocks only the requested byte count (2 for 16-bit reads, 4 for 32-bit reads)
         *   followed by NACK + STOP (verified in STM32 HAL I2C_ITSlaveCplt -> I2C_ITListenCplt).
         */
        private tstTransaction(addr: number, writeBuf: number[], readLen: number): number[] {
            if (!ensureBusBackend(this._port, true)) {
                this._lastIoctlResult = -3;
                return [];
            }
            if (!this._busSynced || !this._sclOut || !this._sdaOut) {
                this.ensureBufDisabled();
            }

            const addr7 = addr & 0x7F;
            if (writeBuf && writeBuf.length > 0) {
                if (!this.i2cStart()) {
                    this._lastIoctlResult = -4;
                    return [];
                }
                if (!this.i2cWriteByte((addr7 << 1) & 0xFE)) {
                    this.i2cStop();
                    if (this._lastStatus < 0xE0) this._lastStatus = 0x10; // NACK_W
                    this._lastIoctlResult = -1;
                    return [];
                }
                for (let i = 0; i < writeBuf.length; i++) {
                    if (!this.i2cWriteByte(writeBuf[i] & 0xFF)) {
                        this.i2cStop();
                        if (this._lastStatus < 0xE0) this._lastStatus = 0x11; // NACK_DATA
                        this._lastIoctlResult = -1;
                        return [];
                    }
                }
                this.i2cStop();
                if (readLen <= 0) {
                    pause(2);
                    this._lastStatus = 0;
                    this._lastIoctlResult = 0;
                    return [];
                }
                // Brief ioctl read (~37 us) for STM32 main() prepareAnswer() + EnableListen_IT();
                // if STM32 needs longer (e.g. during ADC calibration), attempt>0 falls back to pause(1).
                this.readBusPins();
            }

            if (readLen <= 0) return [];

            const wireReadLen = Math.min(4, Math.max(1, readLen));
            for (let attempt = 0; attempt < 4; attempt++) {
                if (!this.i2cStart()) {
                    this._lastIoctlResult = -4;
                    return [];
                }
                if (!this.i2cWriteByte(((addr7 << 1) & 0xFE) | 1)) {
                    this.i2cStop();
                    if (this._lastStatus < 0xE0) this._lastStatus = 0x20; // NACK_R
                    pause(1);
                    continue;
                }
                const bytes: number[] = [];
                let ok = true;
                for (let i = 0; i < wireReadLen; i++) {
                    const b = this.i2cReadByte(i < wireReadLen - 1, i >= readLen);
                    if (b < 0) {
                        ok = false;
                        break;
                    }
                    bytes.push(b);
                }
                this.i2cStop();
                if (!ok) {
                    this._lastIoctlResult = -2;
                    return [];
                }
                this._lastStatus = 0x08;
                this._lastIoctlResult = 0;
                if (bytes.length >= 2) this._lastBytes = [bytes[0], bytes[1]];
                return bytes.slice(0, Math.min(wireReadLen, readLen));
            }

            this._lastIoctlResult = -2;
            return [];
        }

        /**
         * Sends a write-only command ending in a real STOP condition.
         */
        private sendWriteCmd(addr: number, writeBuf: number[]) {
            this.tstTransaction(addr, writeBuf, 0);
        }

        /**
         * Checks if the received byte array from ANALOG_READ represents an invalid/missing response.
         * Does NOT reject [0, 0] since valid bright-white ADC readings can be 0.
         */
        private isNackBytes(bytes: number[], pin: number): boolean {
            if (!bytes || bytes.length < 2) return true;
            if (bytes[0] === 0xFF && bytes[1] === 0xFF) return true;
            if (bytes[0] > 0x0F) return true;
            return false;
        }

        /**
         * Checks if the received byte array from DIGITAL_READ (0x08) is valid.
         * STM32 i2cio-firmware has GPIO_COUNT = 10 (pins 0..9), so upper 6 bits (15..10) are always 0.
         */
        private isValidDigitalPort(bytes: number[]): boolean {
            if (!bytes || bytes.length < 2) return false;
            if ((bytes[0] & 0xFC) !== 0) return false;
            return true;
        }

        /**
         * Switches ONLY Octoliner sensor pins 1..8 (0x01FE) to digital Schmitt-trigger input mode
         * for single-transaction ~5-7 ms reads. Leaves Pin 0 (PWM sensitivity) and Pin 9 (IR LEDs) untouched.
         */
        private ensureDigitalInputMode() {
            if (this._digitalInputReady) return;
            this.sendWriteCmd(this._wireAddress, [CMD_PORT_MODE_INPUT, SENSOR_PINS_MASK_HI, SENSOR_PINS_MASK_LO]);
            this._digitalInputReady = true;
        }

        /**
         * Validates a 4-byte CMD_UID response, rejecting zeros and all-0xFF.
         */
        private isValidUid(bytes: number[]): boolean {
            if (!bytes || bytes.length !== 4) return false;
            const allZero = (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0 && bytes[3] === 0);
            const allFF = (bytes[0] === 0xFF && bytes[1] === 0xFF && bytes[2] === 0xFF && bytes[3] === 0xFF);
            return !allZero && !allFF;
        }

        /**
         * Probes a specific 7-bit I2C address via TST_PIN open-drain I2C.
         * Verifies STM32 i2cio-firmware via CMD_SAY_SLOT ("slot") or two consistent non-zero UID reads.
         */
        private probeWireAddress(addr: number): boolean {
            const slot = this.tstTransaction(addr, [CMD_SAY_SLOT], 4);
            if (slot && slot.length === 4 && slot[0] === 115 && slot[1] === 108 && slot[2] === 111 && slot[3] === 116) {
                return true;
            }
            const uid1 = this.tstTransaction(addr, [CMD_UID], 4);
            if (!this.isValidUid(uid1)) return false;
            pause(4);
            const uid2 = this.tstTransaction(addr, [CMD_UID], 4);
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
         * Changes the sensor's hardware 7-bit I2C address (8..119) via CHANGE_I2C_ADDR (0x02),
         * verifies it replies on the new address, and optionally commits it to STM32 flash via SAVE_I2C_ADDR (0x03).
         */
        public changeHardwareAddress(newAddr: number, saveToFlash: boolean = true): boolean {
            const target = newAddr & 0x7F;
            if (target < 8 || target > 119) return false;
            this.wakeDriver(true);
            const oldAddr = this._wireAddress & 0x7F;
            if (oldAddr === target) {
                return this.probeWireAddress(target);
            }

            // Ensure STM32 is awake out of while (!recieveMessageFlag) boot ADC calibration loop
            this.sendWriteCmd(oldAddr, [CMD_PWM_FREQ, 0x1F, 0x40]);
            pause(25);
            ensureBusBackend(this._port, true, true);
            this.ensureBufDisabled();

            // 1. Switch STM32 I2C1 slave address in RAM
            this.sendWriteCmd(oldAddr, [CMD_CHANGE_I2C_ADDR, target]);
            pause(50);
            ensureBusBackend(this._port, true, true);
            this.ensureBufDisabled();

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
                ensureBusBackend(this._port, true, true);
                this.ensureBufDisabled();
                if (!this.probeWireAddress(target)) {
                    pause(50);
                    ensureBusBackend(this._port, true, true);
                    this.ensureBufDisabled();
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
            if (this._wireAddress === OCTOLINER_I2C_ADDR || this._wireAddress === 66) {
                if (this.changeHardwareAddress(OCTOLINER_EV3_SAFE_ADDR, true)) {
                    control.dmesg(`Octoliner migrated to EV3-safe addr ${this._wireAddress} on port ${this.port()}`);
                }
            }

            this.configureHardware(this._wireAddress);
            // Re-suppress d_iic.c after configureHardware()'s 25ms pause in case lms2012 just noticed plug-in
            ensureBusBackend(this._port, true, true);
            this.ensureBufDisabled();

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

            ensureBusBackend(this._port, true, false);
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
         * @param value sensitivity level from 0 to 255
         */
        //% blockId=octoliner_set_sensitivity
        //% block="set %this sensitivity to %value"
        //% block.loc.ru="установить чувствительность %this на %value"
        //% value.min=0 value.max=255 value.defl=208
        //% group="Configuration"
        //% weight=20
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns="4"
        //% this.fieldOptions.width="300"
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
        //% group="Configuration"
        //% weight=15
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns="4"
        //% this.fieldOptions.width="300"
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
        //% group="Configuration"
        //% weight=10
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns="4"
        //% this.fieldOptions.width="300"
        public setAddress(address: number) {
            this._address = address & 0x7F;
            this._wireAddress = this._address;
            this._initialized = false;
            this._digitalInputReady = false;
        }

        /**
         * Returns the currently configured sensitivity (0 to 255).
         */
        public sensitivity(): number {
            return this._sensitivity;
        }

        /**
         * Sets the raw address passed to d_iic directly and marks hardware ready for init.
         * @param wireAddr address (0 to 255)
         */
        public setWireAddress(wireAddr: number) {
            this._wireAddress = wireAddr & 0xFF;
            this._address = this._wireAddress;
            this._initialized = false;
            this._digitalInputReady = false;
        }

        /**
         * Probes EV3-safe (82 / 0x52) and factory (42 / 0x2A, 66 / 0x42) Octoliner addresses without scanning 1..127.
         * Returns the responding address or -1 if none found.
         */
        public quickConnect(forceWake: boolean = true): number {
            this.wakeDriver(forceWake);
            const cur = this._wireAddress & 0x7F;
            const quickAddrs = [cur, OCTOLINER_EV3_SAFE_ADDR, OCTOLINER_I2C_ADDR, 66];
            for (let pass = 0; pass < 2; pass++) {
                if (pass === 1) {
                    if (!this.recoverBus(cur)) break;
                }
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
            }
            return -1;
        }

        /**
         * Scans I2C addresses 1..127 on this port and returns the first responding address, or -1 if none found.
         */
        //% blockId=octoliner_scan_address
        //% block="%this scan I2C address"
        //% block.loc.ru="сканировать I2C адрес на %this"
        //% group="Configuration"
        //% weight=5
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns="4"
        //% this.fieldOptions.width="300"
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
         * Returns diagnostic string showing wire address, init status, ok/nack counts, and raw bytes.
         */
        public debugInfo(): string {
            if (this._initialized) {
                return `W:${this._wireAddress} ${this._okCount}/${this._nackCount} [${this._lastBytes[0]},${this._lastBytes[1]}]`;
            }
            return `W:${this._wireAddress} NO s:${this._lastStatus} r:${this._lastIoctlResult} [${this._lastBytes[0]},${this._lastBytes[1]}]`;
        }

        /**
         * Raw TST_PIN open-drain I2C probe. Pass cmd1 < 0 for 0-argument commands.
         * Returns "b0,b1,b2,b3" on ACK, or diagnostic code ("BUS_LOW", "SCL_LOW", "NACK_W", "NACK_R", "NO_TST").
         */
        public rawProbe(wireAddr: number, cmd0: number = 0x0C, cmd1: number = 4, forceWake: boolean = true): string {
            this.wakeDriver(forceWake);
            this._lastStatus = 0;
            const writeBuf = cmd1 < 0 ? [cmd0] : [cmd0, cmd1];
            let bytes = this.tstTransaction(wireAddr, writeBuf, 4);
            if ((!bytes || bytes.length < 4) && _tstReady && forceWake) {
                this.recoverBus(wireAddr);
                this._lastStatus = 0;
                bytes = this.tstTransaction(wireAddr, writeBuf, 4);
            }
            if (!bytes || bytes.length < 4) {
                if (!_tstReady) return "NO_TST";
                if (this._lastStatus === 0xE1) return "SCL_LOW";
                if (this._lastStatus === 0xE2) return "BUS_LOW";
                if (this._lastStatus === 0x10) return "NACK_W";
                if (this._lastStatus === 0x11) return "NACK_D";
                if (this._lastStatus === 0x20) return "NACK_R";
                return "ERR";
            }
            return `${bytes[0]},${bytes[1]},${bytes[2]},${bytes[3]}`;
        }

        /**
         * Returns the last transaction result code (0 = OK, -1 = NACK, -2 = timeout, -4 = bus error).
         */
        public lastIoctlResult(): number {
            return this._lastIoctlResult;
        }

        /**
         * Direct hardware initialization attempt using open-drain TST_PIN writes.
         * If the device ACKs, the red PWM LED lights up!
         * @param wireAddr 7-bit address (default is current _wireAddress, 42)
         */
        public testLed(wireAddr: number = -1) {
            const addr = wireAddr < 0 ? this._wireAddress : wireAddr;
            this.wakeDriver();
            this.configureHardware(addr);
        }

        /**
         * Diagnostic electrical helper: forces EV3 Pin 5 (SCL) continuously LOW or floats it HIGH.
         */
        public driveSclLow(enable: boolean) {
            if (ensureBusBackend(this._port, true)) {
                this.ensureBufDisabled();
                this.writeBusPins(!enable, true);
                return;
            }
            const dcm = control.mmap("/dev/lms_dcm", 0, 0);
            if (!dcm) return;
            const buf = control.createBuffer(4);
            for (let i = 0; i < 4; i++) {
                buf.setNumber(NumberFormat.UInt8LE, i, 0x2D);
            }
            buf.setNumber(NumberFormat.UInt8LE, this._port, enable ? 0x30 : 0x66);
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
        //% group="Channels"
        //% weight=50
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns="4"
        //% this.fieldOptions.width="300"
        public readChannel(channel: OctolinerChannel): number {
            this.ensureInit();
            this._digitalInputReady = false;
            const ch = channel & 7;
            const pin = PIN_MAP[ch];

            let bytes: number[] = [];
            for (let attempt = 0; attempt < 2; attempt++) {
                bytes = this.tstTransaction(this._wireAddress, [CMD_ANALOG_READ, pin], 2);
                if (!this.isNackBytes(bytes, pin)) {
                    break;
                }
                pause(1);
            }

            if (this.isNackBytes(bytes, pin)) {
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
            const val = (bytes[0] << 8) | bytes[1];
            const clamped = Math.min(4095, Math.max(0, val));
            this._lastValues[ch] = clamped;
            return clamped;
        }

        /**
         * Returns cached values from the latest readAllChannels() / readBitmask() / linePosition() /
         * fastBitmask() / fastLinePosition() call without triggering extra I2C reads.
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
         * Reads all 8 line sensors in a SINGLE hardware I2C transaction (~5-7 ms, ~150+ Hz)
         * via STM32 CMD_DIGITAL_READ (0x08). Returns 0..255 mask (bit 7 = ch 0 .. bit 0 = ch 7),
         * or -1 on I2C failure. Tune black/white switching level via setSensitivity().
         */
        private readFastBitmaskRaw(): number {
            this.ensureInit();
            this.ensureDigitalInputMode();

            let bytes: number[] = [];
            for (let attempt = 0; attempt < 2; attempt++) {
                bytes = this.tstTransaction(this._wireAddress, [CMD_DIGITAL_READ], 2);
                if (this.isValidDigitalPort(bytes)) {
                    break;
                }
                pause(1);
            }

            if (!this.isValidDigitalPort(bytes)) {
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
            const rawPort = ((bytes[0] << 8) | bytes[1]) & 0x03FF;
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
         * Fast (~5-7 ms) 8-bit binary pattern read using a single STM32 DIGITAL_READ (0x08) transaction.
         * Bit 7 corresponds to channel 0 (far right), bit 0 corresponds to channel 7 (far left).
         * Adjust the switching threshold with setSensitivity().
         */
        //% blockId=octoliner_fast_bitmask
        //% block="%this fast binary pattern"
        //% block.loc.ru="быстрая битовая маска %this"
        //% group="Line"
        //% weight=55
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns="4"
        //% this.fieldOptions.width="300"
        public fastBitmask(): number {
            const mask = this.readFastBitmaskRaw();
            return mask < 0 ? 0 : mask;
        }

        /**
         * Fast (~5-7 ms, ~150+ Hz) line position from -100 to +100 for high-speed PID line following.
         * Reads all 8 sensors in a single STM32 DIGITAL_READ (0x08) transaction.
         * Adjust sensitivity via setSensitivity() if needed for your mounting height.
         */
        //% blockId=octoliner_fast_line_position
        //% block="%this fast line position"
        //% block.loc.ru="быстрое положение линии на %this"
        //% group="Line"
        //% weight=95
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns="4"
        //% this.fieldOptions.width="300"
        public fastLinePosition(): number {
            const mask = this.readFastBitmaskRaw();
            return this.positionFromMask(mask);
        }

        /**
         * Returns an 8-bit binary pattern representing the line state (1 = black/line, 0 = white/background).
         * Bit 7 corresponds to channel 0 (far right), bit 0 corresponds to channel 7 (far left).
         */
        //% blockId=octoliner_read_bitmask
        //% block="%this binary pattern"
        //% block.loc.ru="битовая маска датчиков %this"
        //% group="Line"
        //% weight=60
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns="4"
        //% this.fieldOptions.width="300"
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

            if (validCount === 0) {
                this._lastMask = -1;
                return 0;
            }

            // Dynamic threshold midway between minimum and maximum readings
            const threshold = minVal + ((maxVal - minVal) >> 1);
            let mask = 0;
            for (let i = 0; i < 8; i++) {
                mask = (mask << 1) | (vals[i] > threshold ? 1 : 0);
            }
            this._lastMask = mask;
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
        //% group="Line"
        //% weight=100
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns="4"
        //% this.fieldOptions.width="300"
        public linePosition(): number {
            const mask = this.readBitmask();
            return this.positionFromMask(mask);
        }

        /**
         * Returns smooth analog line position from -100 (far left) to +100 (far right)
         * computed as a continuous weighted center of gravity directly from all 8 12-bit ADC channels (0..4095).
         * Slower (~51 ms) than fastLinePosition() (~6 ms), but provides fine 1-unit resolution between sensors.
         * If line is completely lost, returns the last known side (-100 or +100).
         */
        //% blockId=octoliner_analog_line_position
        //% block="%this smooth line position"
        //% block.loc.ru="плавное положение линии на %this"
        //% group="Line"
        //% weight=90
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns="4"
        //% this.fieldOptions.width="300"
        public analogLinePosition(): number {
            const vals = this.readAllChannels();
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
                return this._lastPosition >= 0 ? 100 : -100;
            }

            const spread = maxVal - minVal;
            // Require real black/white contrast so surface noise on uniform white/black does not jitter Pos
            if (spread < 200) {
                const avg = sumVal / validCount;
                if (avg >= 2048) {
                    // All sensors see dark (intersection)
                    this._lastMask = 0xFF;
                    this._lastPosition = 0;
                    return 0;
                }
                // All sensors see bright white (line lost)
                this._lastMask = 0;
                return this._lastPosition >= 0 ? 100 : -100;
            }

            // Update binary mask cache (bit 7 = ch 0 far right .. bit 0 = ch 7 far left)
            const threshold = minVal + (spread >> 1);
            let mask = 0;
            for (let i = 0; i < 8; i++) {
                mask = (mask << 1) | (vals[i] > threshold ? 1 : 0);
            }
            this._lastMask = mask;

            // Subtract 12.5% deadband above minVal so uneven white background adds zero pull
            const floor = minVal + (spread >> 3);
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
         * Checks whether the sensor detects a line.
         */
        //% blockId=octoliner_is_on_line
        //% block="%this sees line"
        //% block.loc.ru="%this видит линию"
        //% group="Line"
        //% weight=80
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns="4"
        //% this.fieldOptions.width="300"
        public isOnLine(): boolean {
            return this.readBitmask() !== 0;
        }

        /**
         * Checks whether the sensor detects an intersection (all 8 channels detect line).
         */
        //% blockId=octoliner_is_intersection
        //% block="%this sees intersection"
        //% block.loc.ru="%this видит перекресток"
        //% group="Line"
        //% weight=70
        //% this.fieldEditor="images"
        //% this.fieldOptions.columns="4"
        //% this.fieldOptions.width="300"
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
