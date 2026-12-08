// === OCTOLINER v0.2.6 OPEN-DRAIN TST_PIN I2C TEST (PORT 4 & PORT 1 ONLY) ===
// Uses /dev/lms_tst_pin direct open-drain I2C bit-banging with real clock stretching & real STOP,
// disabling EV3 d_analog DCM & d_iic 8-byte autodetect (which freezes STM32 I2C1 in TXIS).
// Checks Port 4 and Port 1 only.

const p4 = sensors.octoliner4;
const p1 = sensors.octoliner1;

function runLive(sensor: sensors.OctolinerSensor, portLabel: string, addr: number, slotStr: string, uidStr: string) {
    brick.clearScreen();
    brick.showString(`OK! ${portLabel} Addr=${addr}      `, 1);
    brick.showString(`SLOT:${slotStr}      `, 2);
    brick.showString(`UID:${uidStr}       `, 3);
    while (true) {
        const vals = sensor.readAllChannels();
        brick.showString(`0-3:${vals[0]} ${vals[1]} ${vals[2]} ${vals[3]}        `, 5);
        brick.showString(`4-7:${vals[4]} ${vals[5]} ${vals[6]} ${vals[7]}        `, 6);
        brick.showString(`Pos:${sensor.linePosition()}          `, 8);
        brick.showString(`${sensor.debugInfo()}        `, 10);
        pause(120);
    }
}

brick.showString("OCTOLINER v0.2.6 TST", 1);
brick.showString(`${p4.tstStatus()}          `, 2);

while (true) {
    const pins4 = p4.busPins();
    const s4 = p4.rawProbe(42, 0x11, -1);
    const u4 = p4.rawProbe(42, 0x00, -1);
    brick.showString(`P4[${pins4}] S:${s4}        `, 4);
    brick.showString(`U4:${u4}               `, 5);
    if (s4 === "115,108,111,116" || (u4 !== "BUS_LOW" && u4 !== "SCL_LOW" && u4 !== "NACK_W" && u4 !== "NACK_R" && u4 !== "NO_TST" && u4 !== "ERR")) {
        const a4 = p4.quickConnect(false);
        if (a4 > 0) {
            runLive(p4, "PORT 4", a4, s4, u4);
        }
    }

    const pins1 = p1.busPins();
    const s1 = p1.rawProbe(42, 0x11, -1);
    const u1 = p1.rawProbe(42, 0x00, -1);
    brick.showString(`P1[${pins1}] S:${s1}        `, 7);
    brick.showString(`U1:${u1}               `, 8);
    if (s1 === "115,108,111,116" || (u1 !== "BUS_LOW" && u1 !== "SCL_LOW" && u1 !== "NACK_W" && u1 !== "NACK_R" && u1 !== "NO_TST" && u1 !== "ERR")) {
        const a1 = p1.quickConnect(false);
        if (a1 > 0) {
            runLive(p1, "PORT 1", a1, s1, u1);
        }
    }

    if (s4 === "SCL_LOW" || s4 === "NACK_W" || s1 === "SCL_LOW" || s1 === "NACK_W") {
        brick.showString("Replug sensor cable!  ", 10);
    } else {
        brick.showString("Plug P4 or P1...      ", 10);
    }
    pause(300);
}
