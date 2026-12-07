// === OCTOLINER v0.2.3 SINGLE-IOCTL MMAP + IIC_SET DIAGNOSTIC ===
// 1. Issues IIC_IOCTL_SETUP once and reads Raw[port][Actual] directly (eliminates zeroed
//    InBuffer and duplicate background transfers from second ioctl call).
// 2. Uses IIC_IOCTL_SET in wakeDriver to exit d_iic autodetect / IIC_SETUP_WAIT immediately.

const sensor = sensors.octoliner4; // TARGET: Port 4

brick.showString("OCTOLINER v0.2.3 P4", 1);
brick.showString("Wait EV3 I2C init...", 2);

// Step 1: Probe 42 first (uses wakeDriver + IIC_SET cleanly), then configure PWM/IR LEDs
const res42_slot = sensor.rawProbe(42, 0x11, -1); // CMD_SAY_SLOT -> expect 115,108,111,116
const res42_uid = sensor.rawProbe(42, 0x00, -1);  // CMD_UID -> 4 bytes
sensor.testLed(42);
const res42_adc = sensor.rawProbe(42, 0x0C, 4);   // CMD_ANALOG_READ pin 4 -> 4 bytes

brick.showString(`SLOT:${res42_slot}      `, 2);
brick.showString(`UID:${res42_uid}       `, 3);
brick.showString(`ADC4:${res42_adc}      `, 4);

let foundAddr = sensor.scanAddress();
if (foundAddr <= 0) {
    pause(800);
    foundAddr = sensor.scanAddress();
}

if (foundAddr > 0) {
    brick.showString(`OK! P4 Addr=${foundAddr}      `, 1);
    while (true) {
        const vals = sensor.readAllChannels();
        brick.showString(`0-3:${vals[0]} ${vals[1]} ${vals[2]} ${vals[3]}        `, 6);
        brick.showString(`4-7:${vals[4]} ${vals[5]} ${vals[6]} ${vals[7]}        `, 7);
        brick.showString(`Pos:${sensor.linePosition()}          `, 9);
        brick.showString(`${sensor.debugInfo()}        `, 11);
        pause(150);
    }
} else {
    // Also test Port 1 live so user can move the cable to Port 1 without reflashing
    const sensor1 = sensors.octoliner1;
    brick.showString("NO ACK ON PORT 4!", 5);
    brick.showString(`P4:${sensor.debugInfo()}`, 6);
    brick.showString("Try plug in Port 1...", 8);

    while (true) {
        const p1uid = sensor1.rawProbe(42, 0x00, -1, true);
        const p1adc = sensor1.rawProbe(42, 0x0C, 4, false);
        brick.showString(`P1 UID:[${p1uid}]    `, 9);
        brick.showString(`P1 ADC:[${p1adc}]    `, 10);
        if (p1uid !== "0,0,0,0" && p1uid !== "0,165,90,60" && p1uid !== "-1,-1,-1,-1" && p1uid !== "255,255,255,255") {
            const p1Addr = sensor1.scanAddress();
            brick.clearScreen();
            brick.showString(`OK! PORT 1 A=${p1Addr}`, 1);
            brick.showString(`UID:${p1uid}`, 2);
            while (true) {
                const vals = sensor1.readAllChannels();
                brick.showString(`0-3:${vals[0]} ${vals[1]} ${vals[2]} ${vals[3]}        `, 4);
                brick.showString(`4-7:${vals[4]} ${vals[5]} ${vals[6]} ${vals[7]}        `, 5);
                brick.showString(`Pos:${sensor1.linePosition()}          `, 7);
                brick.showString(`${sensor1.debugInfo()}        `, 9);
                pause(150);
            }
        }
        pause(400);
    }
}
