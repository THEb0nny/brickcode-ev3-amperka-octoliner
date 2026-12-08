// === OCTOLINER v0.2.18 FAST / SMOOTH ANALOG / BINARY ANALOG TEST (PORTS 1..4) ===
// Scans Ports 1..4 using per-port /dev/lms_tst_pin (WITHOUT TST_PIN_ON or /dev/mem) and per-port IIC_SET_CONN suppression.
// Leaves NXT/EV3 sensors, motor encoders, and power rails completely untouched.
// Live controls: ENTER cycles FAST (~6ms) -> SMTH (~51ms smooth CoG) -> ANLG (~51ms), UP/DOWN adjusts sensitivity.

const ports: sensors.OctolinerSensor[] = [
    sensors.octoliner1,
    sensors.octoliner2,
    sensors.octoliner3,
    sensors.octoliner4
];

function isValidUidStr(uid: string): boolean {
    return uid !== "BUS_LOW" && uid !== "SCL_LOW" && uid !== "NACK_W" &&
        uid !== "NACK_R" && uid !== "NACK_D" && uid !== "NO_TST" && uid !== "ERR";
}

function formatMaskBar(mask: number): string {
    if (mask < 0) return "--------";
    // Display physically LEFT -> RIGHT: channel 7 (bit 0) on left .. channel 0 (bit 7) on right
    let s = "";
    for (let b = 0; b < 8; b++) {
        s += ((mask & (1 << b)) !== 0) ? "#" : ".";
    }
    return s;
}

function drawScanHeader(tstStr: string) {
    brick.clearScreen();
    brick.showString("OCTOLINER v0.2.18 FAST", 1);
    brick.showString(`${tstStr}              `, 2);
}

function runLive(sensor: sensors.OctolinerSensor, portNum: number, addr: number, slotStr: string, uidStr: string) {
    let modeIdx = 0; // 0=FAST (~6ms), 1=SMTH (~51ms smooth analog), 2=ANLG (~51ms binary analog)
    let sens = sensor.sensitivity();
    let enterWasDown = false;
    let upWasDown = false;
    let downWasDown = false;

    brick.clearScreen();
    brick.showString(`OK! P${portNum} A=${addr} FAST   `, 1);
    brick.showString(`SLOT:${slotStr}      `, 2);
    brick.showString(`UID:${uidStr}       `, 3);
    brick.showString(`OK:Mode U/D:Sens(${sens})`, 11);
    brick.showString("Unplug to test next...", 12);

    let disconnectFrames = 0;
    let lastDraw = 0;
    let hzWindowStart = control.millis();
    let hzFrames = 0;
    let hzDisplay = 0;
    let dtSum = 0;
    let dtCount = 0;
    let dtDisplay = 0;

    while (true) {
        const t0 = control.millis();
        let pos = 0;
        if (modeIdx === 0) {
            pos = sensor.fastLinePosition();
        } else if (modeIdx === 1) {
            pos = sensor.analogLinePosition();
        } else {
            pos = sensor.linePosition();
        }
        const dt = control.millis() - t0;

        dtSum += dt;
        dtCount++;
        hzFrames++;

        const mask = sensor.lastBitmask();
        const anyValid = mask >= 0;
        if (!anyValid) {
            disconnectFrames++;
            if (disconnectFrames >= 3) {
                sensor.setAddress(addr);
                return;
            }
        } else {
            disconnectFrames = 0;
        }

        const now = control.millis();
        if (now - hzWindowStart >= 500) {
            const elapsed = now - hzWindowStart;
            hzDisplay = Math.round((hzFrames * 1000) / Math.max(1, elapsed));
            dtDisplay = Math.round(dtSum / Math.max(1, dtCount));
            hzWindowStart = now;
            hzFrames = 0;
            dtSum = 0;
            dtCount = 0;
        }

        if (now - lastDraw >= 120) {
            lastDraw = now;
            const modeTag = modeIdx === 0 ? "FAST" : (modeIdx === 1 ? "SMTH" : "ANLG");
            brick.showString(`OK! P${portNum} A=${addr} ${modeTag}   `, 1);

            if (modeIdx === 0) {
                brick.showString(`LINE:[${formatMaskBar(mask)}] S:${sens}  `, 5);
                brick.showString(`Mask:${mask} (1=blk 0=wht) `, 6);
            } else {
                const vals = sensor.lastChannels();
                brick.showString(`0-3:${vals[0]} ${vals[1]} ${vals[2]} ${vals[3]}        `, 5);
                brick.showString(`4-7:${vals[4]} ${vals[5]} ${vals[6]} ${vals[7]}        `, 6);
            }

            if (anyValid) {
                brick.showString(`Pos:${pos} dt:${dtDisplay}ms ${hzDisplay}Hz  `, 8);
            } else {
                brick.showString("Pos:--- (unplugged)   ", 8);
            }
            brick.showString(`${sensor.debugInfo()}        `, 10);
            brick.showString(`OK:Mode U/D:Sens(${sens}) `, 11);

            // Yield briefly once per ~120ms redraw so buttonPoller & Back button stay responsive
            pause(1);

            const enterDown = brick.buttonEnter.isPressed();
            if (enterDown && !enterWasDown) {
                modeIdx = (modeIdx + 1) % 3;
                hzWindowStart = control.millis();
                hzFrames = 0;
                dtSum = 0;
                dtCount = 0;
            }
            enterWasDown = enterDown;

            const upDown = brick.buttonUp.isPressed();
            if (upDown && !upWasDown) {
                sens = Math.min(255, sens + 4);
                sensor.setSensitivity(sens);
            }
            upWasDown = upDown;

            const downDown = brick.buttonDown.isPressed();
            if (downDown && !downWasDown) {
                sens = Math.max(120, sens - 4);
                sensor.setSensitivity(sens);
            }
            downWasDown = downDown;
        }
    }
}

const tstInfo = ports[0].tstStatus();
drawScanHeader(tstInfo);

let startupScanPasses = 6;

while (true) {
    let anyStuck = false;
    let stuckCode = "";
    let foundAndReturned = false;

    for (let i = 0; i < ports.length; i++) {
        const s = ports[i];
        const portNum = i + 1;
        const conn = s.analogConn();
        // Leave connected NXT/EV3 sensors (e.g. NXT Light Sensor = 119, EV3 UART = 122) completely untouched!
        if (conn === 118 || conn === 119 || conn === 121 || conn === 122) {
            brick.showString(`P${portNum}:LEGO(${conn})          `, 4 + i);
            continue;
        }

        const pins = s.busPins();
        if (startupScanPasses <= 0 && conn === 126 && pins === "1,0") {
            brick.showString(`P${portNum}[1,0] ${conn}:---     `, 4 + i);
            continue;
        }

        let probeAddr = 82;
        let slotStr = s.rawProbe(82, 0x11, -1);
        if (slotStr === "NACK_W") {
            const slot42 = s.rawProbe(42, 0x11, -1);
            if (slot42 === "115,108,111,116" || slot42 !== "NACK_W") {
                probeAddr = 42;
                slotStr = slot42;
            }
        }
        const afterPins = s.busPins();
        brick.showString(`P${portNum}[${afterPins}] ${conn}:${slotStr} `, 4 + i);

        if (slotStr === "SCL_LOW" || slotStr === "BUS_LOW" || slotStr === "NACK_W") {
            if (!(conn === 126 && afterPins === "1,0")) {
                anyStuck = true;
                stuckCode = `${portNum}:${slotStr}`;
            }
        }

        let matched = (slotStr === "115,108,111,116");
        let uidStr = "";
        if (matched || afterPins === "1,1") {
            uidStr = s.rawProbe(probeAddr, 0x00, -1);
            if (!matched && isValidUidStr(uidStr)) {
                matched = true;
            }
        }

        if (matched) {
            const addr = s.quickConnect(false);
            if (addr > 0) {
                runLive(s, portNum, addr, slotStr, uidStr);
                drawScanHeader(tstInfo);
                startupScanPasses = 6;
                foundAndReturned = true;
                break;
            }
        }
    }

    if (startupScanPasses > 0) startupScanPasses--;

    if (!foundAndReturned) {
        if (anyStuck) {
            brick.showString(`Stuck P${stuckCode}->Replug`, 10);
        } else {
            brick.showString("Plug in Port 1..4...  ", 10);
        }
        pause(100);
    }
}
