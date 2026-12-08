// === OCTOLINER v0.2.14 EV3-SAFE ADDR 0x52 (82) + SAFE KERNEL TST_PIN TEST (PORTS 1..4) ===
// Scans Ports 1..4 using per-port /dev/lms_tst_pin (WITHOUT TST_PIN_ON or /dev/mem) and per-port IIC_SET_CONN suppression.
// Leaves NXT/EV3 sensors, motor encoders, and power rails completely untouched.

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

function drawScanHeader(tstStr: string) {
    brick.clearScreen();
    brick.showString("OCTOLINER v0.2.14 SAFE", 1);
    brick.showString(`${tstStr}              `, 2);
}

function runLive(sensor: sensors.OctolinerSensor, portNum: number, addr: number, slotStr: string, uidStr: string) {
    brick.clearScreen();
    brick.showString(`OK! PORT ${portNum} Addr=${addr}      `, 1);
    brick.showString(`SLOT:${slotStr}      `, 2);
    brick.showString(`UID:${uidStr}       `, 3);
    brick.showString("Unplug to test next...", 12);

    let disconnectFrames = 0;
    while (true) {
        const t0 = control.millis();
        const pos = sensor.linePosition();
        const vals = sensor.lastChannels();
        const dt = control.millis() - t0;

        let anyValid = false;
        for (let i = 0; i < 8; i++) {
            if (vals[i] >= 0) {
                anyValid = true;
                break;
            }
        }
        if (!anyValid) {
            disconnectFrames++;
            if (disconnectFrames >= 3) {
                sensor.setAddress(addr);
                return;
            }
        } else {
            disconnectFrames = 0;
        }

        brick.showString(`0-3:${vals[0]} ${vals[1]} ${vals[2]} ${vals[3]}        `, 5);
        brick.showString(`4-7:${vals[4]} ${vals[5]} ${vals[6]} ${vals[7]}        `, 6);
        if (anyValid) {
            brick.showString(`Pos:${pos}  dt:${dt}ms      `, 8);
        } else {
            brick.showString("Pos:--- (unplugged)   ", 8);
        }
        brick.showString(`${sensor.debugInfo()}        `, 10);
        pause(1);
    }
}

const tstInfo = ports[0].tstStatus();
drawScanHeader(tstInfo);

let firstScanPass = true;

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
        if (!firstScanPass && conn === 126 && pins === "1,0") {
            brick.showString(`P${portNum}[1,0] ${conn}:---     `, 4 + i);
            continue;
        }

        let probeAddr = 82;
        let slotStr = s.rawProbe(82, 0x11, -1);
        if (slotStr !== "115,108,111,116" && slotStr !== "SCL_LOW" && slotStr !== "BUS_LOW" && slotStr !== "NO_TST") {
            const slot42 = s.rawProbe(42, 0x11, -1);
            if (slot42 === "115,108,111,116" || slotStr === "NACK_W") {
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
                firstScanPass = true;
                foundAndReturned = true;
                break;
            }
        }
    }

    firstScanPass = false;

    if (!foundAndReturned) {
        if (anyStuck) {
            brick.showString(`Stuck P${stuckCode}->Replug`, 10);
        } else {
            brick.showString("Plug in Port 1..4...  ", 10);
        }
        pause(100);
    }
}
