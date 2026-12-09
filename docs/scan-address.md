# scanAddress

Scan the EV3 input port for a connected Octoliner sensor and return its 7-bit I²C address.

```sig
sensors.octoliner4.scanAddress()
```

First checks common Octoliner addresses (`82`, `42`, `66`), then scans all valid 7-bit addresses (`1..127`). When a sensor responds, it is automatically initialized.

## Returns

* the responding 7-bit I²C address (`1..127`), or `-1` if no Octoliner was found on the port.

## Example

Scan Port 4 and display the detected I²C address on the EV3 screen:

```blocks
let addr = sensors.octoliner4.scanAddress()
brick.showValue("addr", addr, 1)
```

## See Also

[setAddress](github:THEb0nny/brickcode-ev3-amperka-octoliner/docs/set-address)

```package
amperka-octoliner=github:THEb0nny/brickcode-ev3-amperka-octoliner
```
