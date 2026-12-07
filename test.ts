// === OCTOLINER v0.2.5 MINIMAL SPLIT WRITE/READ TEST (PORT 4 & PORT 1 ONLY) ===
// Variant 1: Separates write+STOP and subsequent read-only transfer with a 10ms pause.
// Strictly verifies STM32 response ("slot" or consistent non-zero UID) so an empty port
// (SDA pulled LOW -> 0,0,0,0) cannot trigger a false positive. Checks Port 4 and Port 1 only.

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
        pause(150);
    }
}

brick.showString("OCTOLINER v0.2.5", 1);
brick.showString("Wait 5.5s EV3 I2C...", 2);

let cycle = 0;
while (true) {
    const forceWake = (cycle % 4) === 0;
    cycle++;

    // Probe Port 4 (split write -> 10ms -> read)
    const s4 = p4.rawProbe(42, 0x11, -1, forceWake);
    const u4 = p4.rawProbe(42, 0x00, -1, false);
    brick.showString(`P4 S:${s4}        `, 3);
    brick.showString(`P4 U:${u4}        `, 4);
    const a4 = p4.quickConnect(false);
    if (a4 > 0) {
        runLive(p4, "PORT 4", a4, s4, u4);
    }

    // Probe Port 1 (split write -> 10ms -> read)
    const s1 = p1.rawProbe(42, 0x11, -1, forceWake);
    const u1 = p1.rawProbe(42, 0x00, -1, false);
    brick.showString(`P1 S:${s1}        `, 6);
    brick.showString(`P1 U:${u1}        `, 7);
    const a1 = p1.quickConnect(false);
    if (a1 > 0) {
        runLive(p1, "PORT 1", a1, s1, u1);
    }

    brick.showString("Waiting P4 or P1...   ", 9);
    pause(500);
}
