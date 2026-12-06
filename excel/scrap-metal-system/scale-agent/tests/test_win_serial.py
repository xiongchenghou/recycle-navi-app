import ctypes as C
import subprocess
import sys
import unittest
from unittest import mock

from scale_agent.serial_port import SerialParams, open_port
from scale_agent.win_serial import COMMTIMEOUTS, DCB, INVALID_HANDLE, MAXDWORD, WinSerialPort, device_path, make_dcb, make_timeouts

E71 = SerialParams(9600, 7, "E", 1)


class FakeKernel32:
    def __init__(self, handle=7, state_ok=1, read_ok=1, data=b"", get_ok=1, driver_xon=b"\x11", driver_xoff=b"\x13"):
        self.handle, self.state_ok, self.read_ok, self.data = handle, state_ok, read_ok, data
        self.get_ok, self.driver_xon, self.driver_xoff = get_ok, driver_xon, driver_xoff
        self.opened, self.dcb, self.timeouts = None, None, None
        self.closed, self.written = 0, []

    def CreateFileW(self, path, access, share, _sec, disposition, _flags, _tmpl):
        self.opened = (path, access, share, disposition)
        return self.handle

    def GetCommState(self, _h, ref):
        """ドライバが今持っている値。前のプログラムが流れ制御を入れたままのこともある"""
        d = ref._obj
        d.XonLim, d.XoffLim = 2048, 512
        d.XonChar, d.XoffChar = self.driver_xon, self.driver_xoff
        d.fOutX = d.fInX = d.fOutxCtsFlow = d.fOutxDsrFlow = d.fAbortOnError = d.fParity = 1
        return self.get_ok

    def SetCommState(self, _h, ref):
        """本物と同じく XonChar == XoffChar は拒む（Win32 の SetCommState の決まり）"""
        self.dcb = ref._obj
        if self.dcb.XonChar == self.dcb.XoffChar:
            return 0
        return self.state_ok

    def SetCommTimeouts(self, _h, ref):
        self.timeouts = ref._obj
        return 1

    def ReadFile(self, _h, buf, _n, got, _o):
        if not self.read_ok:
            return 0
        buf.raw = self.data.ljust(len(buf.raw), b"\0")
        got._obj.value = len(self.data)
        return 1

    def WriteFile(self, _h, data, n, got, _o):
        self.written.append(data)
        got._obj.value = n
        return 1

    def CloseHandle(self, _h):
        self.closed += 1


def port(**kw):
    k = FakeKernel32(**kw)
    return WinSerialPort("COM3", E71, kernel32=k, last_error=lambda: 5), k


class WinStructsTest(unittest.TestCase):
    def test_sizes_match_win32(self):
        """Windows へ渡す形。ずれると SetCommState が黙って別の設定を読む"""
        self.assertEqual(C.sizeof(DCB), 28)
        self.assertEqual(C.sizeof(COMMTIMEOUTS), 20)
        self.assertEqual(DCB.ByteSize.offset, 18)

    def test_truck_scale_settings(self):
        d = make_dcb(E71)
        self.assertEqual((d.DCBlength, d.BaudRate, d.ByteSize, d.Parity, d.StopBits), (28, 9600, 7, 2, 0))
        self.assertEqual((d.fBinary, d.fOutX, d.fInX, d.fOutxCtsFlow, d.fOutxDsrFlow), (1, 0, 0, 0, 0))
        self.assertEqual(make_dcb(SerialParams(1200, 8, "N", 2)).StopBits, 2)

    def test_read_does_not_hang_on_a_silent_scale(self):
        t = make_timeouts()
        self.assertEqual((t.ReadIntervalTimeout, t.ReadTotalTimeoutMultiplier, t.ReadTotalTimeoutConstant),
                         (MAXDWORD, MAXDWORD, 200))

    def test_device_path(self):
        self.assertEqual(device_path("COM3"), r"\\.\COM3")
        self.assertEqual(device_path(r"\\.\COM12"), r"\\.\COM12")


class WinSerialPortTest(unittest.TestCase):
    def test_opens_exclusive_and_sets_line(self):
        _, k = port()
        path, _access, share, disposition = k.opened
        self.assertEqual((path, share, disposition), (r"\\.\COM3", 0, 3))
        self.assertEqual(k.dcb.BaudRate, 9600)
        self.assertEqual(k.timeouts.ReadTotalTimeoutConstant, 200)

    def test_xon_and_xoff_differ_or_windows_refuses_the_port(self):
        """fresh DCB は両方 0 で、SetCommState が必ず失敗する（Codex の指摘 #1363）"""
        self.assertNotEqual(make_dcb(E71).XonChar, make_dcb(E71).XoffChar)
        _, k = port(driver_xon=b"\0", driver_xoff=b"\0")
        self.assertEqual((k.dcb.XonChar, k.dcb.XoffChar), (b"\x11", b"\x13"))

    def test_keeps_driver_values_and_turns_flow_control_off(self):
        """ドライバの値へ上書きする。前のプログラムの流れ制御を残すと秤の帧が止まる"""
        _, k = port()
        d = k.dcb
        self.assertEqual((d.XonLim, d.XoffLim), (2048, 512))
        self.assertEqual((d.BaudRate, d.ByteSize, d.Parity, d.StopBits), (9600, 7, 2, 0))
        self.assertEqual((d.fOutX, d.fInX, d.fOutxCtsFlow, d.fOutxDsrFlow, d.fAbortOnError, d.fParity),
                         (0, 0, 0, 0, 0, 0))

    def test_cannot_read_current_state_closes_the_handle(self):
        k = FakeKernel32(get_ok=0)
        with self.assertRaisesRegex(OSError, "回線設定に失敗"):
            WinSerialPort("COM3", E71, kernel32=k, last_error=lambda: 87)
        self.assertEqual(k.closed, 1)

    def test_read_returns_bytes_and_empty_on_silence(self):
        self.assertEqual(port(data=b"\x0201")[0].read(256), b"\x0201")
        self.assertEqual(port()[0].read(256), b"")

    def test_read_failure_raises_so_the_agent_reopens(self):
        with self.assertRaisesRegex(OSError, "COM3 を読めません.*5"):
            port(read_ok=0)[0].read(256)

    def test_busy_port_says_so(self):
        for handle in (INVALID_HANDLE, None):
            with self.assertRaisesRegex(OSError, "別のプログラム"):
                port(handle=handle)

    def test_bad_settings_close_the_handle(self):
        k = FakeKernel32(state_ok=0)
        with self.assertRaises(OSError):
            WinSerialPort("COM3", E71, kernel32=k, last_error=lambda: 87)
        self.assertEqual(k.closed, 1)

    def test_close_is_once(self):
        p, k = port()
        p.close()
        p.close()
        self.assertEqual(k.closed, 1)

    def test_not_on_windows_is_an_oserror_so_the_agent_keeps_retrying(self):
        if hasattr(C, "WinDLL"):
            self.skipTest("Windows")
        with self.assertRaisesRegex(OSError, "Windows"):
            WinSerialPort("COM3", E71)


class OpenPortChoosesWindowsTest(unittest.TestCase):
    def test_com_names_go_to_windows(self):
        for name in ("COM3", "com12", r"\\.\COM12"):
            with mock.patch("scale_agent.win_serial.WinSerialPort", return_value="win") as m:
                self.assertEqual(open_port(name, E71), "win", name)
            m.assert_called_once_with(name, E71)

    def test_agent_loads_without_termios(self):
        """Windows に termios は無い。先頭で import すると代理が起きない"""
        code = ("import sys; sys.modules['termios'] = None; "
                "import scale_agent.agent, scale_agent.serial_port as s; "
                "s.SerialParams(9600, 7, 'E', 1).validate(); print('ok')")
        out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True)
        self.assertEqual(out.stdout.strip(), "ok", out.stderr)


if __name__ == "__main__":
    unittest.main()
