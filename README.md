# Amperka Octoliner Extension for BrickCode (MakeCode) EV3

An extension for **BrickCode (MakeCode) for LEGO® MINDSTORMS® EV3** adding support for the **Amperka Octoliner (v1 and v2 / AMP-B133)** 8-channel IR line-following sensor on any EV3 input port (**1, 2, 3, or 4**).

**Where to buy:** [amperka.ru](https://amperka.ru/product/zelo-follow-line-sensor) · [amperka.com](https://amperka.com/modules/octoliner)

## Features

- **Two line-position reading modes** in a single `linePosition(mode)` block:
  - **`OctolinerMode.Digital` (default)** — **`~1 ms` (~1000 Hz)**: reads all 8 sensors in a single hardware I²C transaction (`CMD_DIGITAL_READ`), 15 discrete steps from `-100` to `+100`. Ideal for high-speed PID line following.
  - **`OctolinerMode.Analog`** — **`~8 ms` (~125 Hz)**: reads all 8 12-bit ADC channels (`0..4095`) and computes a continuous weighted center of gravity with 1-unit resolution and automatic contrast/lighting adaptation.
- **High-speed 100 kHz I²C with full EV3/NXT compatibility:** communicates through BrickCode EV3's native **`FastI2cBus`** (100 kHz with automatic step-down for longer cables) on the sensor's port only, so other connected NXT sensors (including NXT Light Sensors), EV3 sensors, motor encoders, and battery monitoring continue working normally.
- **Supports both Octoliner v1 and v2 (`AMP-B133`):** both revisions share the same `STM32F030F4P6` MCU, `i2cio-firmware`, sensor pin mapping, and I²C protocol.
- **Automatic protection against EV3 I²C lockups:** on first connection, the extension automatically migrates the sensor once from factory 7-bit I²C address `42` (`0x2A`) to EV3-safe address **`82` (`0x52`)** and saves it to STM32 flash. After migration, the sensor starts reliably across EV3 reboots, menu exits, and `PortView` without replugging.

---

## Wiring to EV3

Connect the sensor to any EV3 input port (**1, 2, 3, or 4**) over I²C (connector **X2** on the Octoliner board):

| EV3 Cable Pin | Wire Color | Function | Octoliner X2 Pin |
| :--- | :--- | :--- | :--- |
| **Pin 1** | White | AN (Analog) | *Not connected* |
| **Pin 2** | Black | Auto-ID | *Not connected* |
| **Pin 3** | Red | GND | **G (GND)** |
| **Pin 4** | Green | VCC (+4.3..+5 V) | **V (+5V)** |
| **Pin 5** | Yellow | SCL (I²C Clock) | **C (SCL)** |
| **Pin 6** | Blue | SDA (I²C Data) | **D (SDA)** |

### Important: I²C Pull-Up Matching for EV3

EV3 input ports have `4.7 kΩ` series protection resistors on `Pin 5` and `Pin 6`. Combined with the Octoliner's onboard `4.7 kΩ` pull-up resistors (`R8` and `R9` on v1), they form a voltage divider that prevents the EV3 from pulling SDA/SCL down to a valid logic LOW. Use one of the following hardware options:

- **Option A (no extra ICs):** remove the onboard I²C pull-up resistors on `SDA`/`SCL` (**`R8` and `R9`, `4.7 kΩ`** on v1; check the board layout on v2) and add external **`47–82 kΩ`** pull-up resistors (recommended `82 kΩ`) to **`3.3 V`** (on v1: Pin `1` of the unpopulated `X1` header).
- **Option B (no soldering on the Octoliner board):** connect the I²C lines through a bidirectional I²C buffer (e.g. **`TCA9517`**), leaving the onboard pull-up resistors untouched — works for both v1 and v2.

![Octoliner v1 board layout: X1 (3.3 V), R8/R9 pull-ups, and X2 connector](./docs/octoliner_board_annotated.png)

![Option A wiring diagram with external 47-82 kOhm pull-up resistors](./docs/octoliner_variant_a_wiring.png)

---

## Installation

1. Open [https://brickcode.org](https://brickcode.org) (or MakeCode for EV3).
2. Create a new project or open an existing one.
3. Open **Extensions** from the gear menu.
4. Paste the repository URL:
   ```text
   https://github.com/THEb0nny/brickcode-ev3-amperka-octoliner
   ```
   and press Enter.

---

## Automatic I²C Address Migration (`42 → 82`) and Factory Restore

The stock EV3 kernel I²C driver (`d_iic`) periodically scans 7-bit addresses `0x01..0x50` (`1..80`) in the background (in the brick menu and `PortView`) using 8-byte reads. When this scan hits the factory Octoliner address `42` (`0x2A`), the STM32 firmware stalls holding `SCL` low (`SCL_LOW`).

To prevent this permanently:
- When an Octoliner is first detected at address `42`, the extension automatically changes its 7-bit I²C address to **`82` (`0x52`)** (outside `d_iic`'s scan range) and saves it to STM32 flash.
- In EV3's built-in `PortView`, the port with Octoliner will show as `UNKNOWN` — this is expected and ensures the EV3 kernel does not interfere with the sensor.
- If you later want to use the same Octoliner back on **Arduino / Raspberry Pi** at factory address `42` (`0x2A`), call once:
  ```typescript
  sensors.octoliner4.restoreFactoryAddress();
  ```

---

## Command Reference

Sensors are available on all 4 EV3 input ports as `sensors.octoliner1`, `sensors.octoliner2`, `sensors.octoliner3`, and `sensors.octoliner4`.

> **Channel orientation on the Octoliner board** (sensors facing down toward the track, viewed from above the robot): channel **`7`** is far **left** (`-100`), channels **`3–4`** are **center** (`0`), and channel **`0`** is far **right** (`+100`). This matches the official Amperka `Octoliner` library.

### Available Blocks

| Group | Block | TypeScript | Output / Speed | Description |
| :--- | :--- | :--- | :--- | :--- |
| **Line** | `%this line position %mode` | `linePosition(mode)` | `-100..+100` (`~1 ms` Digital / `~8 ms` Analog) | Line offset from center (`-100` left, `0` center, `+100` right) |
| **Line** | `%this sees line` | `isOnLine()` | `boolean` (`~8 ms`) | `true` if any sensor detects the dark line |
| **Line** | `%this sees intersection` | `isIntersection()` | `boolean` (`~8 ms`) | `true` if all 8 sensors detect black (`mask == 255`) |
| **Line** | `%this binary pattern` | `readBitmask()` | `0..255` (`~8 ms`) | 8-bit line mask from 8 analog channels (auto-threshold) |
| **Line** | `%this digital binary pattern` | `digitalBitmask()` | `0..255` (`~0.9 ms`) | 8-bit line mask in a single I²C transaction |
| **Channels** | `%this channel %channel value` | `readChannel(channel)` | `0..4095` (`~1 ms`) | Raw 12-bit ADC value for one channel (`0` white, `4095` black) |
| **Configuration** | `set %this sensitivity to %value` | `setSensitivity(value)` | `void` (`0..255`, default `208`) | Sets phototransistor sensitivity (also tunes `Digital` mode threshold) |
| **Configuration** | `set %this IR light %on` | `setIRLight(on)` | `void` (`ON`/`OFF`) | Turns IR LED illumination on or off (works identically on v1 & v2) |
| **Configuration** | `set %this I2C address to %address` | `setAddress(address)` | `void` (`1..127`) | Sets target 7-bit I²C address in driver |
| **Configuration** | `%this scan I2C address` | `scanAddress()` | `1..127` or `-1` | Scans port for a responding Octoliner and initializes it |

### Additional TypeScript Methods

| Method | Returns | Speed | Description |
| :--- | :--- | :--- | :--- |
| `readAllChannels()` | `number[]` | `~8 ms` | Reads all 8 raw 12-bit ADC channels (`0..4095`) into an array |
| `lastChannels()` | `number[]` | `0 ms` | Returns cached channel values from the latest read (no I²C traffic) |
| `lastBitmask()` | `number` | `0 ms` | Returns cached 8-bit mask (`0..255`, or `-1` on error) from the latest read |
| `sensitivity()` | `number` | `0 ms` | Returns the currently configured sensitivity (`0..255`) |
| `port()` | `number` | `0 ms` | Returns the EV3 input port number (`1..4`) |
| `quickConnect(forceWake?)` | `number` | `~20–60 ms` | Quickly probes `82` / `42` / `66` (auto-selecting up to 100 kHz) and initializes the sensor |
| `changeHardwareAddress(newAddr, saveToFlash?)` | `boolean` | `~150 ms` | Changes the sensor's hardware 7-bit I²C address (`8..119`) and optionally saves it to STM32 flash |
| `restoreFactoryAddress()` | `boolean` | `~150 ms` | Restores factory 7-bit I²C address `42` (`0x2A`) in STM32 flash |

### Enums

- **`OctolinerMode`**:
  - `OctolinerMode.Digital` — single-transaction hardware digital read (`~1 ms`, ~1000 Hz, 15 discrete steps).
  - `OctolinerMode.Analog` — 8-channel 12-bit ADC read with continuous weighted center of gravity (`~8 ms`, ~125 Hz, 1-unit resolution).
- **`OctolinerChannel`**: `Channel0` (far right) … `Channel3` (center right), `Channel4` (center left) … `Channel7` (far left).

### Usage Details

#### Line Position (`linePosition`)
```typescript
// Digital mode (default, ~1 ms / ~1000 Hz, 15 steps)
let posDigital = sensors.octoliner4.linePosition(OctolinerMode.Digital);

// Smooth analog mode (~8 ms / ~125 Hz, 1-unit weighted CoG across 8x ADC)
let posSmooth = sensors.octoliner4.linePosition(OctolinerMode.Analog);
```
Returns line offset from center in the range **`-100`** (left) through **`0`** (center) to **`+100`** (right). If the line is lost, retains the last known position (`0` at startup, matching the official Amperka library).

#### Binary Pattern & Cached Mask
```typescript
let digitalMask = sensors.octoliner4.digitalBitmask(); // ~0.9 ms, single I2C read
let analogMask = sensors.octoliner4.readBitmask(); // ~8 ms, auto-threshold 8x ADC
let cachedMask = sensors.octoliner4.lastBitmask(); // 0 ms (from latest linePosition/Bitmask)
```
8-bit mask (`1` = black/line, `0` = white/background): **bit 7 = channel 0 (right)**, **bit 0 = channel 7 (left)** — compatible with the official Amperka library.

#### Line & Intersection Detection
```typescript
if (sensors.octoliner4.isOnLine()) {
    // Sensor detects a line
}

if (sensors.octoliner4.isIntersection()) {
    // All 8 sensors see black (mask == 255)
}
```
> Inside a tight `~1 ms` PID loop, prefer checking `sensors.octoliner4.lastBitmask()` (`=== 255` or `=== 0`) after `linePosition(OctolinerMode.Digital)` — it takes `0 ms` with no extra I²C read.

#### Reading Individual Analog Channels
```typescript
let ch0 = sensors.octoliner4.readChannel(OctolinerChannel.Channel0); // 0..4095
let all = sensors.octoliner4.readAllChannels(); // array of 8 values (0..4095)
let cached = sensors.octoliner4.lastChannels(); // cached values without extra I2C reads
```
Darker surfaces reflect less IR light and produce higher values (`0` = bright white, `4095` = black).

#### Sensitivity, IR Light, and Address Configuration
```typescript
sensors.octoliner4.setSensitivity(208); // 0..255 (default 208)
sensors.octoliner4.setIRLight(true);    // IR illumination ON/OFF (works on v1 & v2)
sensors.octoliner4.setAddress(82);      // set 7-bit I2C address (default 82)
let found = sensors.octoliner4.scanAddress(); // scan port for sensor address
sensors.octoliner4.restoreFactoryAddress();   // restore factory address 42 in flash
```
> **Tip for `Digital` mode:** the black/white switching threshold is handled in hardware by the STM32 Schmitt trigger, so after changing sensor mounting height, tune `setSensitivity(...)` once (typically `190..240`) so white surfaces read all `0`s and the black line reads clean `1`s.

---

## Example: High-Speed Proportional Line Follower (~1000 Hz)

```typescript
const baseSpeed = 50;
const kp = 0.5;

sensors.octoliner4.setSensitivity(208);

while (true) {
    let error = sensors.octoliner4.linePosition(OctolinerMode.Digital);
    let turn = error * kp;
    motors.largeBC.tank(baseSpeed + turn, baseSpeed - turn);
}
```

> To keep the full `~1 ms` loop speed, avoid calling `brick.showString(...)` on every iteration — throttle screen updates to every 100–200 ms or disable them during competition runs.

---

#### Metadata (used for search, rendering)

* for PXT/ev3
* supportedTargets: ev3
