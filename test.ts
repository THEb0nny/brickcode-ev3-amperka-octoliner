// === OCTOLINER v0.2.2 SYNC + readLen=4 FIX DIAGNOSTIC ===
// 1. davinci-iic.c shifts addr << 1 internally -> use 7-bit address 42!
// 2. Writes use readLen=4 (emits STOP AND drains STM32 aTxBuffer cleanly!).
// 3. Keeps SLOT/UID/ADC probes on screen alongside live channels and ok/nack stats.

const sensor = sensors.octoliner4; // TARGET: Port 4

brick.showString("OCTOLINER v0.2.2 P4", 1);
brick.showString("Wait EV3 I2C init...", 2);

// Step 1: Turn on PWM/IR LEDs at 7-bit address 42 (uses readLen=4)
sensor.testLed(42);

// Step 2: Show raw 4-byte responses for address 42 (padded 0-arg commands avoid stale echo)
brick.showString("Probing addr 42...", 2);
const res42_slot = sensor.rawProbe(42, 0x11, -1); // CMD_SAY_SLOT -> expect 115,108,111,116
const res42_uid = sensor.rawProbe(42, 0x00, -1);  // CMD_UID -> 4 bytes
const res42_adc = sensor.rawProbe(42, 0x0C, 4);   // CMD_ANALOG_READ pin 4 -> 4 bytes

brick.showString(`SLOT:${res42_slot}      `, 2);
brick.showString(`UID:${res42_uid}       `, 3);
brick.showString(`ADC4:${res42_adc}      `, 4);

const foundAddr = sensor.scanAddress();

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
        sensor1.testLed(42);
        const p1uid = sensor1.rawProbe(42, 0x00, -1);
        const p1adc = sensor1.rawProbe(42, 0x0C, 4);
        brick.showString(`P1 UID:[${p1uid}]`, 9);
        brick.showString(`P1 ADC:[${p1adc}]`, 10);
        if (p1uid !== "0,0,0,0" && p1uid !== "0,165,90,60" && p1uid !== "-1,-1,-1,-1" && p1uid !== "255,255,255,255") {
            brick.clearScreen();
            brick.showString("FOUND ON PORT 1!!", 1);
            while (true) {
                const vals = sensor1.readAllChannels();
                brick.showString(`0-3:${vals[0]} ${vals[1]} ${vals[2]} ${vals[3]}        `, 3);
                brick.showString(`4-7:${vals[4]} ${vals[5]} ${vals[6]} ${vals[7]}        `, 4);
                brick.showString(`Pos:${sensor1.linePosition()}          `, 6);
                brick.showString(`${sensor1.debugInfo()}        `, 8);
                pause(150);
            }
        }
        pause(500);
    }
}
