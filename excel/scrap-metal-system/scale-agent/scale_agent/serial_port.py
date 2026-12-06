"""シリアル口を標準ライブラリで開く。raw・速度／データ長／停止／パリティは設定。

Linux・Mac の tty は termios、Windows の COM 口は win_serial.py、Mac で線を直に読むのは usb_pl2303.py。
🔴 termios は Windows に無いので、この文件の先頭で import しない（import した途端に代理が起きなくなる）。

- 小秤 耀華: 1200・8N1（P3=4）
- 大秤 NU-01A の PC 用 RS-232C 板: 4800〜57600bps・7/8 ビット・停止 1/2・パリティ選択（方案 §4.2b）
pty（模擬秤）にもそのまま使える。
"""
from __future__ import annotations

import os
import re
from dataclasses import dataclass

BAUDS = (1200, 2400, 4800, 9600, 19200, 38400, 57600)
COM_PORT = re.compile(r"(\\\\\.\\)?COM\d+", re.IGNORECASE)
PARITIES = ("N", "E", "O")
USB_PL2303 = "usb:pl2303"


@dataclass(frozen=True)
class SerialParams:
    baud: int = 1200
    data_bits: int = 8
    parity: str = "N"
    stop_bits: int = 1

    def validate(self) -> None:
        if self.baud not in BAUDS:
            raise ValueError(f"速度 {self.baud} は使えません（{sorted(BAUDS)}）")
        if self.data_bits not in (7, 8):
            raise ValueError(f"データ長 {self.data_bits} は使えません（7 / 8）")
        if self.parity not in PARITIES:
            raise ValueError(f"パリティ {self.parity} は使えません（N / E / O）")
        if self.stop_bits not in (1, 2):
            raise ValueError(f"停止ビット {self.stop_bits} は使えません（1 / 2）")

    def cflag(self) -> int:
        """termios の c_cflag（速度は別）"""
        import termios
        self.validate()
        flag = termios.CREAD | termios.CLOCAL
        flag |= termios.CS8 if self.data_bits == 8 else termios.CS7
        if self.stop_bits == 2:
            flag |= termios.CSTOPB
        if self.parity != "N":
            flag |= termios.PARENB
            if self.parity == "O":
                flag |= termios.PARODD
        return flag

    def label(self) -> str:
        return f"{self.baud} {self.data_bits}{self.parity}{self.stop_bits}"


def open_serial(path: str, params: SerialParams = SerialParams()) -> int:
    import termios
    cflag = params.cflag()
    speed = getattr(termios, f"B{params.baud}")
    fd = os.open(path, os.O_RDWR | os.O_NOCTTY)
    attrs = termios.tcgetattr(fd)
    attrs[0] = 0  # iflag
    attrs[1] = 0  # oflag
    attrs[2] = cflag
    attrs[3] = 0  # lflag
    attrs[4] = speed  # ispeed
    attrs[5] = speed  # ospeed
    attrs[6][termios.VMIN] = 0
    attrs[6][termios.VTIME] = 2  # 0.2 秒で read を返す（止まった秤で固まらない）
    termios.tcsetattr(fd, termios.TCSANOW, attrs)
    return fd


class PosixPort:
    def __init__(self, fd: int) -> None:
        self.fd = fd

    def read(self, size: int = 256) -> bytes:
        return os.read(self.fd, size)

    def write(self, data: bytes) -> None:
        os.write(self.fd, data)

    def close(self) -> None:
        os.close(self.fd)


def open_port(path: str, params: SerialParams = SerialParams()):
    """PORT の設定から口を開く。COM3 → Windows、``usb:pl2303`` → Mac で線を直に読む、他は tty"""
    if path == USB_PL2303:
        from .usb_pl2303 import Pl2303Port
        return Pl2303Port(params)
    if COM_PORT.fullmatch(path):
        from .win_serial import WinSerialPort
        return WinSerialPort(path, params)
    return PosixPort(open_serial(path, params))
