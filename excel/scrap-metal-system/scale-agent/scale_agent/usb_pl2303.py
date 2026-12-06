"""ELECOM UC-SGT1（PL2303 系・VID 056E / PID 5004）を libusb で直に読む。Mac での開発用。

macOS 自带の PLCOM はこの VID を知らず /dev/cu.* が出ない（2026-11-06 実測）。Linux と Windows は
ドライバが効くので普通のシリアルで開く —— この口は使わない。
🔴 受信だけ。bulk OUT を呼ばないので秤へは 1 字も届かない。libusb は Homebrew の物を ctypes で読む
（brew install libusb）。同じ線を別のプログラムが掴んでいると開けない（LIBUSB_ERROR_ACCESS）。
"""
from __future__ import annotations

import ctypes as C
import ctypes.util
import os

from .serial_port import SerialParams

VENDOR_ID, PRODUCT_ID = 0x056E, 0x5004
EP_IN = 0x83
READ_TIMEOUT_MS = 200
ERROR_TIMEOUT = -7
LIBRARY_PATHS = ("/opt/homebrew/lib/libusb-1.0.0.dylib", "/usr/local/lib/libusb-1.0.0.dylib")
PARITY_CODES = {"N": 0, "O": 1, "E": 2}


def line_coding(params: SerialParams) -> bytes:
    """CDC SET_LINE_CODING の 7 字: 速度 4 字・停止（0=1 ビット 2=2 ビット）・パリティ・データ長"""
    params.validate()
    return params.baud.to_bytes(4, "little") + bytes(
        [0 if params.stop_bits == 1 else 2, PARITY_CODES[params.parity], params.data_bits])


def load_libusb():
    for path in (*LIBRARY_PATHS, ctypes.util.find_library("usb-1.0")):
        if path and (os.path.sep not in path or os.path.exists(path)):
            lib = C.CDLL(path)
            lib.libusb_open_device_with_vid_pid.restype = C.c_void_p
            lib.libusb_open_device_with_vid_pid.argtypes = [C.c_void_p, C.c_uint16, C.c_uint16]
            lib.libusb_claim_interface.argtypes = [C.c_void_p, C.c_int]
            lib.libusb_release_interface.argtypes = [C.c_void_p, C.c_int]
            lib.libusb_close.argtypes = [C.c_void_p]
            lib.libusb_error_name.restype = C.c_char_p
            lib.libusb_error_name.argtypes = [C.c_int]
            lib.libusb_control_transfer.argtypes = [C.c_void_p, C.c_uint8, C.c_uint8, C.c_uint16, C.c_uint16,
                                                    C.c_char_p, C.c_uint16, C.c_uint]
            lib.libusb_bulk_transfer.argtypes = [C.c_void_p, C.c_ubyte, C.c_char_p, C.c_int,
                                                 C.POINTER(C.c_int), C.c_uint]
            return lib
    raise OSError("libusb が見つかりません（brew install libusb）")


class Pl2303Port:
    def __init__(self, params: SerialParams, lib=None) -> None:
        self._lib = lib or load_libusb()
        self._lib.libusb_init(None)
        self._h = self._lib.libusb_open_device_with_vid_pid(None, VENDOR_ID, PRODUCT_ID)
        if not self._h:
            self._lib.libusb_exit(None)
            raise OSError("線が見つかりません（056E:5004 が挿さっていない）")
        r = self._lib.libusb_claim_interface(self._h, 0)
        if r != 0:
            name = self._error(r)
            self._lib.libusb_close(self._h)
            self._lib.libusb_exit(None)
            self._h = None
            raise OSError(f"線を掴めません {name}（別のプログラムが使っていませんか）")
        try:
            self._setup(params)
        except Exception:
            self.close()  # 掴んだままだと 2 秒後の開き直しが全部「別のプログラム」になる
            raise
        self._buf = C.create_string_buffer(256)

    def _error(self, code: int) -> str:
        return self._lib.libusb_error_name(code).decode("ascii", "replace")

    def _setup(self, params: SerialParams) -> None:
        def vendor_read(value: int) -> None:
            self._lib.libusb_control_transfer(self._h, 0xC0, 1, value, 0, C.create_string_buffer(1), 1, 1000)

        def vendor_write(value: int, index: int) -> None:
            self._lib.libusb_control_transfer(self._h, 0x40, 1, value, index, None, 0, 1000)

        # PL2303 チップ自身の初期化（Linux pl2303.c と同じ手順）。秤には届かない
        for index in (0, 1):
            vendor_read(0x8484); vendor_write(0x0404, index); vendor_read(0x8484); vendor_read(0x8383)
        vendor_write(0, 1); vendor_write(1, 0); vendor_write(2, 0x44)
        coding = line_coding(params)
        r = self._lib.libusb_control_transfer(self._h, 0x21, 0x20, 0, 0, coding, len(coding), 1000)
        if r < 0:
            raise OSError(f"回線の設定に失敗 {self._error(r)}")
        vendor_write(0, 0)  # フロー制御なし
        self._lib.libusb_control_transfer(self._h, 0x21, 0x22, 3, 0, None, 0, 1000)  # DTR+RTS

    def read(self, _size: int = 256) -> bytes:
        got = C.c_int(0)
        r = self._lib.libusb_bulk_transfer(self._h, EP_IN, self._buf, len(self._buf), C.byref(got), READ_TIMEOUT_MS)
        if r not in (0, ERROR_TIMEOUT):
            raise OSError(f"線を読めません {self._error(r)}")
        return self._buf.raw[:got.value]

    def write(self, _data: bytes) -> None:
        raise OSError("この口は受信だけです")

    def close(self) -> None:
        if self._h:
            self._lib.libusb_release_interface(self._h, 0)
            self._lib.libusb_close(self._h)
            self._lib.libusb_exit(None)
            self._h = None
