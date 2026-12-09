# setIRLight

Turn the onboard IR illumination LEDs on or off.

```sig
sensors.octoliner4.setIRLight(true)
```

Works identically on both **Octoliner v1** and **Octoliner v2 (`AMP-B133`)**. Turning the IR light off when the sensor is idle saves approximately `60–80 mA` of EV3 battery current.

## Parameters

* **on**: `true` (`ON`) to enable IR illumination, `false` (`OFF`) to disable it.

## Example

Turn the IR light on while tracking and off after stopping:

```blocks
sensors.octoliner4.setIRLight(true)
pause(2000)
sensors.octoliner4.setIRLight(false)
```

## See Also

[setSensitivity](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/set-sensitivity)

```package
amperka-octoliner=github:THEb0nny/brickcode-ev3-amperka-octoliner
```
