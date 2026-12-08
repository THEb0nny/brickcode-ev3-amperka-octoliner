// === OCTOLINER v0.2.10 /dev/mem GPIO + ALL-PORTS TEST (PORTS 1..4) ===
// Scans Ports 1..4 using direct AM1808 GPIO (/dev/mem) open-drain I2C without disabling NXT/EV3 sensors or encoders.
// Fixes d_iic PINLow BufDisable latch + lms2012 background replug re-arm race, and shows battery voltage.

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
    const v = Math.round(brick.batteryInfo(BatteryProperty.Voltage) * 100) / 100;
    brick.clearScreen();
    brick.showString("OCTOLINER v0.2.10 MEM", 1);
    brick.showString(`${tstStr} Bat:${v}V   `, 2);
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
        pause(5);
    }
}

const tstInfo = ports[0].tstStatus();
drawScanHeader(tstInfo);

while (true) {
    let anyStuck = false;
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
        if (conn === 126 && pins === "1,0") {
            brick.showString(`P${portNum}[1,0] ---          `, 4 + i);
            continue;
        }

        const slotStr = s.rawProbe(42, 0x11, -1);
        brick.showString(`P${portNum}[${pins}] ${slotStr}          `, 4 + i);

        if (slotStr === "SCL_LOW" || slotStr === "NACK_W") {
            anyStuck = true;
        }

        let matched = (slotStr === "115,108,111,116");
        let uidStr = "";
        if (matched || pins === "1,1") {
            uidStr = s.rawProbe(42, 0x00, -1);
            if (!matched && isValidUidStr(uidStr)) {
                matched = true;
            }
        }

        if (matched) {
            const addr = s.quickConnect(false);
            if (addr > 0) {
                runLive(s, portNum, addr, slotStr, uidStr);
                drawScanHeader(tstInfo);
                foundAndReturned = true;
                break;
            }
        }
    }

    if (!foundAndReturned) {
        if (anyStuck) {
            brick.showString("Replug sensor if stuck", 10);
        } else {
            brick.showString("Plug in Port 1..4...  ", 10);
        }
        pause(50);
    }
}
