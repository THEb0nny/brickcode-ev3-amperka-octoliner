// === OCTOLINER PORT 4 SYNC I2C TEST (v0.2.0) ===
// Fixes EV3 lms2012.h status bits: IIC_DATA_READY = 0x08, IIC_WRITE_REQUEST = 0x10.

const sensor = sensors.octoliner4; // TARGET: Port 4

brick.showString("OCTOLINER v0.2.0", 1);
brick.showString("Wait EV3 I2C init...", 2);

// wakeDriver inside testLed waits until EV3 boot I2C scan finishes (~4.5s)
sensor.testLed(84);
sensor.testLed(42);

const priority = [84, 42, 132, 66, 85, 2, 16, 32, 64, 128];

brick.showString("Priority Scan:", 2);
let found = -1;
let line = 3;
let firstResult = "";

for (let i = 0; i < priority.length; i++) {
    const addr = priority[i];
    const res = sensor.rawProbe(addr, 12, 4);
    const ioctlRes = sensor.lastIoctlResult();
    const rowStr = `A:${addr} r:${ioctlRes} [${res}]`;
    if (i === 0) firstResult = rowStr;
    brick.showString(rowStr, line);
    line++;
    if (line > 10) {
        pause(1500);
        line = 3;
    }

    const parts = res.split(",");
    const b0 = parseInt(parts[0]);
    const b1 = parseInt(parts[1]);
    const isEcho = (b0 === 12 && b1 === 4) || (b0 === 4 && b1 === 12);
    const isZero = (b0 === 0 && b1 === 0);
    const isFF = (b0 === 255 && b1 === 255);
    const isInvalid = (b0 < 0 || b1 < 0);

    if (!isEcho && !isZero && !isFF && !isInvalid) {
        found = addr;
        brick.showString(`FOUND A:${addr}!`, 2);
        sensor.testLed(addr);
        pause(1500);
        break;
    }
    pause(30);
}

if (found < 0) {
    brick.showString("Deep Scan 1..127:", 2);
    for (let a = 1; a < 128; a++) {
        const wire = a << 1;
        const res = sensor.rawProbe(wire, 12, 4);
        if (a % 8 === 0) {
            brick.showString(`Scan W:${wire} [${res}]`, 3);
        }

        const parts = res.split(",");
        const b0 = parseInt(parts[0]);
        const b1 = parseInt(parts[1]);
        const isEcho = (b0 === 12 && b1 === 4) || (b0 === 4 && b1 === 12);
        const isZero = (b0 === 0 && b1 === 0);
        const isFF = (b0 === 255 && b1 === 255);
        const isInvalid = (b0 < 0 || b1 < 0);

        if (!isEcho && !isZero && !isFF && !isInvalid) {
            found = wire;
            brick.showString(`FOUND W:${wire} [${res}]`, 2);
            sensor.testLed(wire);
            pause(1500);
            break;
        }
    }
}

if (found >= 0) {
    sensor.setWireAddress(found);
    brick.clearScreen();
    brick.showString(`OK! Wire=${found}`, 1);
    while (true) {
        const vals = sensor.readAllChannels();
        brick.showString(`0-3: ${vals[0]} ${vals[1]} ${vals[2]} ${vals[3]}`, 3);
        brick.showString(`4-7: ${vals[4]} ${vals[5]} ${vals[6]} ${vals[7]}`, 4);
        brick.showString(`Pos: ${sensor.linePosition()}   `, 6);
        brick.showString(sensor.debugInfo(), 8);
        pause(150);
    }
} else {
    brick.clearScreen();
    brick.showString("NO ACK ON ANY ADDR", 1);
    brick.showString(firstResult, 3);
    brick.showString(sensor.debugInfo(), 4);
    while (true) {
        pause(1000);
    }
}
