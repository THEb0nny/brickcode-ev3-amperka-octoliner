# setAddress

Set the 7-bit I²C address that the driver uses to communicate with the Octoliner on this port.

```sig
sensors.octoliner4.setAddress(82)
```

On EV3, the extension automatically migrates factory Octoliner sensors (`42` / `0x2A`) to the EV3-safe address **`82` (`0x52`)** so the EV3 kernel `d_iic` scanner (`0x01..0x50`) cannot lock the sensor. Use `setAddress` only if you have manually configured a custom I²C address.

## Parameters

* **address**: 7-bit I²C address from `1` to `127` (default `82` on EV3, `42` factory).

## Example

Communicate with an Octoliner configured at custom address `84`:

```blocks
sensors.octoliner4.setAddress(84)
brick.showValue("pos", sensors.octoliner4.linePosition(OctolinerMode.Digital), 1)
```

## See Also

[scanAddress](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/scan-address)

```package
amperka-octoliner=github:THEb0nny/brickcode-ev3-amperka-octoliner
```
