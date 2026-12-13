# linePosition

Get the detected line position relative to the center of the Octoliner sensor, from `-100` (far left) to `+100` (far right).

```sig
sensors.octoliner4.linePosition(OctolinerMode.Digital)
```

When the line is centered under the sensor (channels `3` and `4`), `0` is returned. If the line is completely lost, the sensor returns the last known side (`-100` or `+100`).

## Parameters

* **mode**: the reading mode to use:
    * ``Digital`` – single-transaction hardware digital read (`~1 ms` / `~1000 Hz`, 15 discrete steps). Ideal for high-speed PID line following.
    * ``Analog`` – 8-channel 12-bit ADC read (`~8 ms` / `~125 Hz`) computing a continuous weighted center of gravity with 1-unit resolution and automatic contrast adaptation.

## Returns

* a number from `-100` (far left, channel `7`) through `0` (center) to `+100` (far right, channel `0`).

## Example

Follow a black line using a proportional controller in digital mode:

```blocks
sensors.octoliner4.setSensitivity(208)
forever(function () {
    let error = sensors.octoliner4.linePosition(OctolinerMode.Digital)
    let turn = error * 0.5
    motors.largeBC.tank(50 + turn, 50 - turn)
})
```

## See Also

[digitalBitmask](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/digital-bitmask),
[readBitmask](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/read-bitmask),
[setSensitivity](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/set-sensitivity)

```package
amperka-octoliner=github:THEb0nny/brickcode-ev3-amperka-octoliner
```
