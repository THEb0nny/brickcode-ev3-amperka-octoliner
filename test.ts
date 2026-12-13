// === OCTOLINER FAST I2C 100/150/200 kHz BENCHMARK & LIVE TEST ===
// Automatically finds Octoliner on Ports 1..4 (without touching LEGO/NXT ports),
// sweeps 100 / 150 / 200 kHz (measuring Fast Hz, Analog Hz, wire us, NACKs, and ADC uniqueness),
// then enters live monitor starting in ANLG mode showing all 8 raw channels.
// Controls in live monitor:
// - ENTER: toggle Analog / Fast
// - RIGHT: cycle I2C frequency (100 / 150 / 200 kHz)
// - UP / DOWN: sensitivity +4 / -4
// - LEFT: re-run 100/150/200 kHz sweep benchmark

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

const SWEEP_FREQS = [100, 150, 200];

// Returns the highest tested frequency (kHz) that achieved 0 NACKs (fallback: 100).
function runBatchBenchmark(sensor: sensors.OctolinerSensor, portNum: number): number {
    const bus = sensors.fastI2c(portNum);
    while (true) {
        brick.clearScreen();
        brick.showString(`BENCH P${portNum} 100/150/200k`, 1);
        brick.showString("Sweeping frequencies...", 3);

        const lineA: string[] = [];
        const lineB: string[] = [];
        let bestFreq = 100;
        let bestAnlgChg = 0;
        let bestAnlgDen = 99;
        let bestChChg = 0;
        let bestChDen = 199;
        let bestChUq = 0;
        let bestChMin = 0;
        let bestChMax = 0;

        for (let fi = 0; fi < SWEEP_FREQS.length; fi++) {
            const f = SWEEP_FREQS[fi];
            brick.showString(`Testing ${f} kHz...     `, 5);
            bus.setFrequency(f);
            pause(2);
            bus.resetStats();

            // Quick probe: 10 fast reads to verify bus stability at this frequency
            let probeFail = false;
            for (let p = 0; p < 10; p++) {
                sensor.linePosition(OctolinerMode.Fast);
                const pst = bus.getStats();
                if (pst.nackCount > 2 || pst.freqKhz !== f) {
                    probeFail = true;
                    break;
                }
            }

            if (probeFail) {
                const pst = bus.getStats();
                lineA.push(`${f}k FAIL (drop:${pst.freqKhz}k)`);
                lineB.push(`  OK:${pst.okCount} N:${pst.nackCount} ST:${pst.stretchTimeouts}`);
                // Re-stabilize at 100 kHz before next step
                bus.setFrequency(100);
                pause(5);
                continue;
            }

            bus.resetStats();
            const fastRes = benchOp(500, () => {
                sensor.linePosition(OctolinerMode.Fast);
            });
            const wireFastUs = bus.getStats().lastDurationUs;
            pause(1);

            const anlgIters = 100;
            const anlgFrames: number[][] = [];
            const anlgRes = benchOp(anlgIters, () => {
                sensor.linePosition(OctolinerMode.Analog);
                anlgFrames.push(sensor.lastChannels());
            });
            let anlgChg = 0;
            for (let i = 1; i < anlgFrames.length; i++) {
                const cur = anlgFrames[i];
                const prev = anlgFrames[i - 1];
                for (let k = 0; k < 8; k++) {
                    if (cur[k] !== prev[k]) {
                        anlgChg++;
                        break;
                    }
                }
            }
            pause(1);

            const chIters = 200;
            const chVals: number[] = [];
            benchOp(chIters, () => {
                chVals.push(sensor.readChannel(OctolinerChannel.Channel0));
            });
            let chChg = 0;
            let chMin = 9999;
            let chMax = -1;
            const chSeen: number[] = [];
            for (let i = 0; i < chVals.length; i++) {
                const v = chVals[i];
                if (i > 0 && v !== chVals[i - 1]) chChg++;
                if (v >= 0) {
                    if (v < chMin) chMin = v;
                    if (v > chMax) chMax = v;
                    if (chSeen.indexOf(v) < 0) chSeen.push(v);
                }
            }

            const st = bus.getStats();
            const dropped = st.freqKhz !== f;
            if (dropped) {
                lineA.push(`${f}k DROP->${st.freqKhz}k`);
            } else {
                lineA.push(`${f}k F:${fastRes[2]}Hz A:${anlgRes[2]}Hz`);
            }
            lineB.push(`  w:${wireFastUs}us N:${st.nackCount} ST:${st.stretchTimeouts}`);

            if (!dropped && st.nackCount === 0) {
                bestFreq = f;
                bestAnlgChg = anlgChg;
                bestAnlgDen = anlgIters - 1;
                bestChChg = chChg;
                bestChDen = chIters - 1;
                bestChUq = chSeen.length;
                bestChMin = chMin;
                bestChMax = chMax;
            }
        }

        // Apply fastest clean frequency for live monitor
        bus.setFrequency(bestFreq);

        // Summary screen (hold until ENTER -> Live or LEFT -> Re-run)
        brick.clearScreen();
        brick.showString(`P${portNum} SWEEP rpu:${Math.round(bus.nativeReadsPerUs() * 10)} C++`, 1);
        brick.showString(lineA[0], 2);
        brick.showString(lineB[0], 3);
        brick.showString(lineA[1], 4);
        brick.showString(lineB[1], 5);
        brick.showString(lineA[2], 6);
        brick.showString(lineB[2], 7);
        brick.showString(`C0chg:${bestChChg}/${bestChDen} uq:${bestChUq}`, 8);
        brick.showString(`C0:${bestChMin}-${bestChMax} A:${bestAnlgChg}/${bestAnlgDen}`, 9);
        brick.showString(`Live:${bestFreq}k  Batt:${brick.batteryInfo(BatteryProperty.Level)}%`, 10);
        brick.showString("ENTER:Live  L:Re-run", 12);

        while (true) {
            if (brick.buttonEnter.isPressed()) {
                while (brick.buttonEnter.isPressed()) pause(10);
                return bestFreq;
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
const liveBus = sensors.fastI2c(portNum);
let liveFreq = runBatchBenchmark(octo, portNum);
let freqIdx = SWEEP_FREQS.indexOf(liveFreq);
if (freqIdx < 0) freqIdx = 0;

let fastMode = false;
let sens = octo.sensitivity();
let enterDownPrev = false;
let upDownPrev = false;
let downDownPrev = false;
let leftDownPrev = false;
let rightDownPrev = false;

let lastDraw = 0;
let winStart = control.millis();
let frames = 0;
let uniqFrames = 0;
let hzDisp = 0;
let dtSumUs = 0;
let avgUsDisp = 0;
let uniqDisp = 0;
let winFramesDisp = 0;
let uniqPctDisp = 0;
let prevMask = -1;
let prevVals: number[] = [-1, -1, -1, -1, -1, -1, -1, -1];

brick.clearScreen();

while (true) {
    const t0 = control.micros();
    const pos = octo.linePosition(fastMode ? OctolinerMode.Fast : OctolinerMode.Analog);
    dtSumUs += (control.micros() - t0);
    frames++;

    if (fastMode) {
        const curMask = octo.lastBitmask();
        if (prevMask >= 0 && curMask !== prevMask) {
            uniqFrames++;
        }
        prevMask = curMask;
    } else {
        const curVals = octo.lastChannels();
        let diff = false;
        for (let k = 0; k < 8; k++) {
            if (prevVals[k] >= 0 && curVals[k] !== prevVals[k]) {
                diff = true;
            }
            prevVals[k] = curVals[k];
        }
        if (diff) uniqFrames++;
    }

    const now = control.millis();
    if (now - winStart >= 500) {
        const elMs = Math.max(1, now - winStart);
        hzDisp = Math.round((frames * 1000) / elMs);
        avgUsDisp = Math.round(dtSumUs / Math.max(1, frames));
        uniqDisp = uniqFrames;
        winFramesDisp = frames;
        uniqPctDisp = Math.round((uniqFrames * 100) / Math.max(1, frames));
        winStart = now;
        frames = 0;
        uniqFrames = 0;
        dtSumUs = 0;
    }

    if (now - lastDraw >= 200) {
        lastDraw = now;
        const m = octo.lastBitmask();
        const curKhz = liveBus.getStats().freqKhz;
        brick.showString(`P${portNum} ${curKhz}k ${fastMode ? "FAST" : "ANLG"} S:${sens}`, 1);
        brick.showString(`LINE:[${formatMask(m)}]`, 2);
        brick.showString(`Pos:${pos}  Mask:${m}`, 3);
        if (fastMode) {
            brick.showString("FAST 1-tx digital", 4);
            brick.showString("(OK -> Analog 8ch)", 5);
            brick.showString(`EdgeChg:${uniqDisp}/${winFramesDisp}`, 7);
        } else {
            const v = octo.lastChannels();
            brick.showString(`0:${v[0]} ${v[1]} ${v[2]} ${v[3]}`, 4);
            brick.showString(`4:${v[4]} ${v[5]} ${v[6]} ${v[7]}`, 5);
            brick.showString(`Uniq:${uniqDisp}/${winFramesDisp} (${uniqPctDisp}%)`, 7);
        }
        brick.showString(`dt:${fmtTenthsMs(avgUsDisp)}ms ${hzDisp}Hz`, 6);
        brick.showString(`${octo.debugInfo()}`, 9);
        brick.showString(`Batt:${brick.batteryInfo(BatteryProperty.Level)}%`, 10);
        brick.showString("R:100/150/200kHz", 11);
        brick.showString("OK:Md U/D:Sn L:Bm", 12);

        pause(1);

        const enterDown = brick.buttonEnter.isPressed();
        if (enterDown && !enterDownPrev) {
            fastMode = !fastMode;
            winStart = control.millis();
            frames = 0;
            uniqFrames = 0;
            dtSumUs = 0;
            prevMask = -1;
            prevVals = [-1, -1, -1, -1, -1, -1, -1, -1];
        }
        enterDownPrev = enterDown;

        const rightDown = brick.buttonRight.isPressed();
        if (rightDown && !rightDownPrev) {
            freqIdx = (freqIdx + 1) % SWEEP_FREQS.length;
            liveFreq = SWEEP_FREQS[freqIdx];
            liveBus.setFrequency(liveFreq);
            winStart = control.millis();
            frames = 0;
            uniqFrames = 0;
            dtSumUs = 0;
            prevMask = -1;
            prevVals = [-1, -1, -1, -1, -1, -1, -1, -1];
        }
        rightDownPrev = rightDown;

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
            liveFreq = runBatchBenchmark(octo, portNum);
            freqIdx = SWEEP_FREQS.indexOf(liveFreq);
            if (freqIdx < 0) freqIdx = 0;
            brick.clearScreen();
            winStart = control.millis();
            frames = 0;
            uniqFrames = 0;
            dtSumUs = 0;
            prevMask = -1;
            prevVals = [-1, -1, -1, -1, -1, -1, -1, -1];
        }
        leftDownPrev = leftDown;
    }
}
