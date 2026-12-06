"""Windows の COM 口を kernel32 で開く（標準ライブラリだけ・ctypes）。事務所 PC で秤を読む本線。

ELECOM UC-SGT1 はドライバを入れると COM3 などに見える。同じ口は 1 つのプログラムしか開けない
（Serister などを閉じてから）。受信は 0.2 秒で返すので、止まった秤でも固まらない。
"""
from __future__ import annotations

import ctypes as C

GENERIC_READ, GENERIC_WRITE = 0x80000000, 0x40000000
OPEN_EXISTING = 3
INVALID_HANDLE = C.c_void_p(-1).value
MAXDWORD = 0xFFFFFFFF
READ_WAIT_MS = 200
WRITE_WAIT_MS = 1000
PARITY_CODES = {"N": 0, "O": 1, "E": 2}
STOP_CODES = {1: 0, 2: 2}
DTR_CONTROL_ENABLE = RTS_CONTROL_ENABLE = 1
XON, XOFF = b"\x11", b"\x13"


class DCB(C.Structure):
    _fields_ = [
        ("DCBlength", C.c_uint32), ("BaudRate", C.c_uint32),
        ("fBinary", C.c_uint32, 1), ("fParity", C.c_uint32, 1), ("fOutxCtsFlow", C.c_uint32, 1),
        ("fOutxDsrFlow", C.c_uint32, 1), ("fDtrControl", C.c_uint32, 2), ("fDsrSensitivity", C.c_uint32, 1),
        ("fTXContinueOnXoff", C.c_uint32, 1), ("fOutX", C.c_uint32, 1), ("fInX", C.c_uint32, 1),
        ("fErrorChar", C.c_uint32, 1), ("fNull", C.c_uint32, 1), ("fRtsControl", C.c_uint32, 2),
        ("fAbortOnError", C.c_uint32, 1), ("fDummy2", C.c_uint32, 17),
        ("wReserved", C.c_uint16), ("XonLim", C.c_uint16), ("XoffLim", C.c_uint16),
        ("ByteSize", C.c_uint8), ("Parity", C.c_uint8), ("StopBits", C.c_uint8),
        ("XonChar", C.c_char), ("XoffChar", C.c_char), ("ErrorChar", C.c_char), ("EofChar", C.c_char),
        ("EvtChar", C.c_char), ("wReserved1", C.c_uint16),
    ]


class COMMTIMEOUTS(C.Structure):
    _fields_ = [(n, C.c_uint32) for n in ("ReadIntervalTimeout", "ReadTotalTimeoutMultiplier",
                                          "ReadTotalTimeoutConstant", "WriteTotalTimeoutMultiplier",
                                          "WriteTotalTimeoutConstant")]


def device_path(name: str) -> str:
    r"""COM10 以上は \\.\COM10 と書かないと開けないので、いつも付ける"""
    return name if name.startswith("\\\\.\\") else "\\\\.\\" + name


def make_dcb(params, current: DCB | None = None) -> DCB:
    """ドライバの今の値（current）へ上書きする。流れ制御なし・パリティの検査は OS に任せず帧の検査（BCC）で捨てる

    🔴 XonChar と XoffChar が同じだと SetCommState は必ず失敗する（使わなくても）。両方を明示する。
    """
    params.validate()
    dcb = current if current is not None else DCB()
    dcb.DCBlength = C.sizeof(DCB)
    dcb.BaudRate = params.baud
    dcb.fBinary = 1
    dcb.fParity = dcb.fOutxCtsFlow = dcb.fOutxDsrFlow = dcb.fDsrSensitivity = 0
    dcb.fOutX = dcb.fInX = dcb.fErrorChar = dcb.fNull = dcb.fAbortOnError = 0
    dcb.fDtrControl = DTR_CONTROL_ENABLE
    dcb.fRtsControl = RTS_CONTROL_ENABLE
    dcb.XonChar, dcb.XoffChar = XON, XOFF
    dcb.ByteSize = params.data_bits
    dcb.Parity = PARITY_CODES[params.parity]
    dcb.StopBits = STOP_CODES[params.stop_bits]
    return dcb


def make_timeouts() -> COMMTIMEOUTS:
    """届いた分はすぐ返す・何も無ければ 0.2 秒で空を返す（Win32 の決まった組み合わせ）"""
    return COMMTIMEOUTS(MAXDWORD, MAXDWORD, READ_WAIT_MS, 0, WRITE_WAIT_MS)


def load_kernel32():
    if not hasattr(C, "WinDLL"):
        raise OSError("COM 口は Windows でしか開けません")
    k = C.WinDLL("kernel32", use_last_error=True)
    k.CreateFileW.restype = C.c_void_p
    k.CreateFileW.argtypes = [C.c_wchar_p, C.c_uint32, C.c_uint32, C.c_void_p, C.c_uint32, C.c_uint32, C.c_void_p]
    k.GetCommState.argtypes = [C.c_void_p, C.POINTER(DCB)]
    k.SetCommState.argtypes = [C.c_void_p, C.POINTER(DCB)]
    k.SetCommTimeouts.argtypes = [C.c_void_p, C.POINTER(COMMTIMEOUTS)]
    k.ReadFile.argtypes = [C.c_void_p, C.c_char_p, C.c_uint32, C.POINTER(C.c_uint32), C.c_void_p]
    k.WriteFile.argtypes = [C.c_void_p, C.c_char_p, C.c_uint32, C.POINTER(C.c_uint32), C.c_void_p]
    k.CloseHandle.argtypes = [C.c_void_p]
    return k


class WinSerialPort:
    def __init__(self, name: str, params, kernel32=None, last_error=None) -> None:
        self._k = kernel32 or load_kernel32()
        self._last_error = last_error or C.get_last_error
        self._name = name
        self._h = self._k.CreateFileW(device_path(name), GENERIC_READ | GENERIC_WRITE, 0, None, OPEN_EXISTING, 0, None)
        if self._h in (None, INVALID_HANDLE):
            self._h = None
            self._fail("開けません（無い口か、別のプログラムが使っています）")
        current, timeouts = DCB(), make_timeouts()
        current.DCBlength = C.sizeof(DCB)
        if (not self._k.GetCommState(self._h, C.byref(current))
                or not self._k.SetCommState(self._h, C.byref(make_dcb(params, current)))
                or not self._k.SetCommTimeouts(self._h, C.byref(timeouts))):
            code = self._last_error()
            self.close()
            raise OSError(f"{name} の回線設定に失敗（Windows エラー {code}）")
        self._buf = C.create_string_buffer(256)

    def _fail(self, what: str) -> None:
        raise OSError(f"{self._name} を{what}（Windows エラー {self._last_error()}）")

    def read(self, size: int = 256) -> bytes:
        got = C.c_uint32(0)
        if not self._k.ReadFile(self._h, self._buf, min(size, len(self._buf)), C.byref(got), None):
            self._fail("読めません")
        return self._buf.raw[:got.value]

    def write(self, data: bytes) -> None:
        got = C.c_uint32(0)
        if not self._k.WriteFile(self._h, data, len(data), C.byref(got), None):
            self._fail("書けません")

    def close(self) -> None:
        if self._h is not None:
            self._k.CloseHandle(self._h)
            self._h = None
