// === OCTOLINER v0.2.1 SYNC + STOP FIX DIAGNOSTIC ===
// 1. davinci-iic.c shifts addr << 1 internally -> use 7-bit address 42!
// 2. davinci-iic.c omits I2C STOP when readLen == 0 -> all writes use readLen=1!
// 3. Reads use readLen=4 to drain STM32 aTxBuffer cleanly back to LISTEN state.

const sensor = sensors.octoliner4; // TARGET: Port 4

brick.showString("OCTOLINER v0.2.1 P4", 1);
brick.showString("Wait EV3 I2C init...", 2);

// Step 1: Turn on LED at 7-bit address 42 (uses readLen=1 so STOP is emitted!)
sensor.testLed(42);

// Step 2: Show raw 4-byte responses for address 42
brick.showString("Probing addr 42...", 2);
const res42_uid = sensor.rawProbe(42, 0, 0);   // CMD_UID (0x00) -> 4 bytes
const res42_adc = sensor.rawProbe(42, 12, 4);  // CMD_ANALOG_READ pin 4 -> 4 bytes

brick.showString(`42 UID:[${res42_uid}]`, 3);
brick.showString(`42 ADC:[${res42_adc}]`, 4);

const foundAddr = sensor.scanAddress();

if (foundAddr > 0) {
    brick.clearScreen();
    brick.showString(`OK! P4 Addr=${foundAddr}`, 1);
    while (true) {
        const vals = sensor.readAllChannels();
        brick.showString(`0-3: ${vals[0]} ${vals[1]} ${vals[2]} ${vals[3]}`, 3);
        brick.showString(`4-7: ${vals[4]} ${vals[5]} ${vals[6]} ${vals[7]}`, 4);
        brick.showString(`Pos: ${sensor.linePosition()}    `, 6);
        brick.showString(sensor.debugInfo(), 8);
        pause(150);
    }
} else {
    // Also test Port 1 live so user can move the cable to Port 1 without reflashing
    const sensor1 = sensors.octoliner1;
    brick.showString("NO ACK ON PORT 4!", 2);
    brick.showString(`P4: ${sensor.debugInfo()}`, 5);
    brick.showString("Try plug in Port 1...", 7);

    while (true) {
        sensor1.testLed(42);
        const p1uid = sensor1.rawProbe(42, 0, 0);
        const p1adc = sensor1.rawProbe(42, 12, 4);
        brick.showString(`P1 UID:[${p1uid}]`, 8);
        brick.showString(`P1 ADC:[${p1adc}]`, 9);
        if (p1uid !== "0,0,0,0" && p1uid !== "-1,-1,-1,-1" && p1uid !== "255,255,255,255") {
            brick.clearScreen();
            brick.showString("FOUND ON PORT 1!!", 1);
            while (true) {
                const vals = sensor1.readAllChannels();
                brick.showString(`0-3: ${vals[0]} ${vals[1]} ${vals[2]} ${vals[3]}`, 3);
                brick.showString(`4-7: ${vals[4]} ${vals[5]} ${vals[6]} ${vals[7]}`, 4);
                brick.showString(`Pos: ${sensor1.linePosition()}    `, 6);
                pause(150);
            }
        }
        pause(500);
    }
}
