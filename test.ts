// === OCTOLINER FAST I2C BENCHMARK & LIVE TEST ===
// Automatically finds Octoliner on Ports 1..4 (without touching LEGO/NXT ports),
// runs zero-UI batch benchmarks for Fast/Mask/Analog/Channel, then enters live monitor.
// Controls in live monitor:
// - ENTER: toggle Fast / Analog
// - UP / DOWN: sensitivity +4 / -4
// - LEFT: re-run batch benchmark

function formatMask(mask: number): string {
    if (mask < 0) return "--------";
    let s = "";
    for (let b = 0; b < 8; b++) {
        s += ((mask & (1 << b)) !== 0) ? "#" : ".";
    }
    return s;
}

function findOctolinerPort(): number {
    const all = [sensors.octoliner1, sensors.octoliner2, sensors.octoliner3, sensors.octoliner4];
    for (let i = 0; i < all.length; i++) {
        const s = all[i];
        const conn = s.analogConn();
        // Skip LEGO NXT/EV3 sensors so they stay completely untouched
        if (conn === 118 || conn === 119 || conn === 121 || conn === 122) {
            continue;
        }
        if (s.quickConnect(true) > 0) {
            return i + 1;
        }
    }
    return -1;
}

function getSensorByPort(portNum: number): sensors.OctolinerSensor {
    if (portNum === 1) return sensors.octoliner1;
    if (portNum === 2) return sensors.octoliner2;
    if (portNum === 3) return sensors.octoliner3;
    return sensors.octoliner4;
}

function benchOp(iters: number, fn: () => void): number[] {
    let maxUs = 0;
    const tStart = control.micros();
    for (let i = 0; i < iters; i++) {
        const t0 = control.micros();
        fn();
        const dt = control.micros() - t0;
        if (dt > maxUs) maxUs = dt;
    }
    const totalUs = Math.max(1, control.micros() - tStart);
    const avgUs = Math.round(totalUs / iters);
    const hz = Math.round((iters * 1000000) / totalUs);
    return [avgUs, maxUs, hz];
}

function fmtTenthsMs(us: number): string {
    const t = Math.round(us / 100);
    const whole = Math.floor(t / 10);
    const frac = t % 10;
    return `${whole}.${frac}`;
}

function runBatchBenchmark(sensor: sensors.OctolinerSensor, portNum: number): void {
    const bus = sensors.fastI2c(portNum);
    while (true) {
        brick.clearScreen();
        brick.showString(`BENCH P${portNum} ${sensor.tstStatus()}`, 1);
        brick.showString("Measuring (no UI)...", 3);

        // Warm up
        sensor.linePosition(OctolinerMode.Fast);
        bus.resetStats();

        const fastRes = benchOp(500, () => {
            sensor.linePosition(OctolinerMode.Fast);
        });
        const wireFastUs = bus.getStats().lastDurationUs;
        pause(1);

        const maskRes = benchOp(500, () => {
            sensor.fastBitmask();
        });
        pause(1);

        const anlgRes = benchOp(100, () => {
            sensor.linePosition(OctolinerMode.Analog);
        });
        pause(1);

        const chRes = benchOp(200, () => {
            sensor.readChannel(OctolinerChannel.Channel0);
        });
        const st = bus.getStats();

        // Summary screen (hold until ENTER -> Live or LEFT -> Re-run)
        brick.clearScreen();
        brick.showString(`P${portNum} ${st.freqKhz}k OK:${st.okCount} N:${st.nackCount}`, 1);
        brick.showString(`STR:${st.stretchTimeouts} h${st.halfDelayReads} u${Math.round(st.usPerDelayRead * 10)} b${Math.round(st.baseBitUs)}`, 2);
        brick.showString(`FAST:${fmtTenthsMs(fastRes[0])}ms ${fastRes[2]}Hz`, 4);
        brick.showString(` max:${fmtTenthsMs(fastRes[1])}ms wire:${wireFastUs}us`, 5);
        brick.showString(`MASK:${fmtTenthsMs(maskRes[0])}ms ${maskRes[2]}Hz`, 6);
        brick.showString(`ANLG:${fmtTenthsMs(anlgRes[0])}ms ${anlgRes[2]}Hz`, 7);
        brick.showString(`CH0 :${fmtTenthsMs(chRes[0])}ms ${chRes[2]}Hz`, 8);
        brick.showString(`Batt:${brick.batteryInfo(BatteryProperty.Level)}%`, 10);
        brick.showString("ENTER:Live  L:Re-run", 12);

        while (true) {
            if (brick.buttonEnter.isPressed()) {
                while (brick.buttonEnter.isPressed()) pause(10);
                return;
            }
            if (brick.buttonLeft.isPressed()) {
                while (brick.buttonLeft.isPressed()) pause(10);
                break;
            }
            pause(20);
        }
    }
}

brick.clearScreen();
brick.showString("Scanning Ports 1..4...", 1);
let portNum = findOctolinerPort();
while (portNum < 0) {
    brick.showString("Connect Octoliner...", 3);
    const allSensors = [sensors.octoliner1, sensors.octoliner2, sensors.octoliner3, sensors.octoliner4];
    let row = 5;
    for (let pi = 0; pi < allSensors.length && row <= 11; pi++) {
        const s = allSensors[pi];
        const conn = s.analogConn();
        if (conn === 118 || conn === 119 || conn === 121 || conn === 122) {
            brick.showString(`P${pi + 1}:c${conn} LEGO            `, row++);
        } else {
            const bus = sensors.fastI2c(pi + 1);
            const p82 = s.rawProbe(82, 0x00, -1, false);
            const p42 = (p82.indexOf("NACK") >= 0 || p82 === "ERR") ? s.rawProbe(42, 0x00, -1, false) : p82;
            let lbl = p42 === p82 ? p82 : `8:${p82} 4:${p42}`;
            if (conn === 120 && p42 === "NACK_W") {
                bus.setFrequency(20);
                const found = bus.scan();
                bus.setFrequency(100);
                lbl = found.length > 0 ? `sc:${found[0]}` : "NACKW sc-";
            }
            brick.showString(`P${pi + 1}:c${conn} ${lbl}    `, row++);
            if (row <= 12) {
                brick.showString(` ${bus.debugPins()}       `, row++);
            }
        }
    }
    if (row <= 12) {
        const st = sensors.fastI2c(4).getStats();
        brick.showString(`H:${st.hwAvailable ? 1 : 0} hd:${st.halfDelayReads} b:${Math.round(st.baseBitUs)}  `, row++);
    }
    while (row <= 12) {
        brick.showString("                      ", row++);
    }
    pause(300);
    portNum = findOctolinerPort();
}

const octo = getSensorByPort(portNum);
runBatchBenchmark(octo, portNum);

let fastMode = true;
let sens = octo.sensitivity();
let enterDownPrev = false;
let upDownPrev = false;
let downDownPrev = false;
let leftDownPrev = false;

let lastDraw = 0;
let winStart = control.millis();
let frames = 0;
let hzDisp = 0;
let dtSumUs = 0;
let avgUsDisp = 0;

brick.clearScreen();

while (true) {
    const t0 = control.micros();
    const pos = octo.linePosition(fastMode ? OctolinerMode.Fast : OctolinerMode.Analog);
    dtSumUs += (control.micros() - t0);
    frames++;

    const now = control.millis();
    if (now - winStart >= 500) {
        const elMs = Math.max(1, now - winStart);
        hzDisp = Math.round((frames * 1000) / elMs);
        avgUsDisp = Math.round(dtSumUs / Math.max(1, frames));
        winStart = now;
        frames = 0;
        dtSumUs = 0;
    }

    if (now - lastDraw >= 200) {
        lastDraw = now;
        const m = octo.lastBitmask();
        brick.showString(`P${portNum} ${fastMode ? "FAST" : "ANLG"} S:${sens}   `, 1);
        brick.showString(`LINE:[${formatMask(m)}]`, 3);
        brick.showString(`Pos:${pos}  Mask:${m}   `, 4);
        brick.showString(`dt:${fmtTenthsMs(avgUsDisp)}ms ${hzDisp}Hz   `, 6);
        brick.showString(`${octo.debugInfo()}   `, 8);
        brick.showString(`Batt:${brick.batteryInfo(BatteryProperty.Level)}%   `, 10);
        brick.showString("OK:Mode U/D:Sens L:Bm", 12);

        pause(1);

        const enterDown = brick.buttonEnter.isPressed();
        if (enterDown && !enterDownPrev) {
            fastMode = !fastMode;
            winStart = control.millis();
            frames = 0;
            dtSumUs = 0;
        }
        enterDownPrev = enterDown;

        const upDown = brick.buttonUp.isPressed();
        if (upDown && !upDownPrev) {
            sens = Math.min(255, sens + 4);
            octo.setSensitivity(sens);
        }
        upDownPrev = upDown;

        const downDown = brick.buttonDown.isPressed();
        if (downDown && !downDownPrev) {
            sens = Math.max(80, sens - 4);
            octo.setSensitivity(sens);
        }
        downDownPrev = downDown;

        const leftDown = brick.buttonLeft.isPressed();
        if (leftDown && !leftDownPrev) {
            runBatchBenchmark(octo, portNum);
            brick.clearScreen();
            winStart = control.millis();
            frames = 0;
            dtSumUs = 0;
        }
        leftDownPrev = leftDown;
    }
}
