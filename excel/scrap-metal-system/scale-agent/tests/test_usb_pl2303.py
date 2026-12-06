import unittest
from unittest import mock

from scale_agent.serial_port import SerialParams, USB_PL2303, open_port
from scale_agent.usb_pl2303 import Pl2303Port, line_coding


class FakeLibusb:
    def __init__(self, claim=0, bulk=(0, b""), line=0):
        self.claim, self.bulk, self.line = claim, bulk, line
        self.released = self.closed = self.exited = 0
        self.bulk_endpoints = []
        self.coding = None

    def libusb_init(self, _):
        return 0

    def libusb_exit(self, _):
        self.exited += 1

    def libusb_open_device_with_vid_pid(self, _, vid, pid):
        return 1 if (vid, pid) == (0x056E, 0x5004) else None

    def libusb_claim_interface(self, _, __):
        return self.claim

    def libusb_release_interface(self, _, __):
        self.released += 1

    def libusb_close(self, _):
        self.closed += 1

    def libusb_error_name(self, code):
        return b"LIBUSB_ERROR_%d" % abs(code)

    def libusb_control_transfer(self, _h, _rt, request, _v, _i, data, _n, _t):
        if request == 0x20:
            self.coding = data
            return self.line
        return 0

    def libusb_bulk_transfer(self, _h, endpoint, buf, _n, got, _t):
        self.bulk_endpoints.append(endpoint)
        code, data = self.bulk
        buf.raw = data.ljust(len(buf.raw), b"\0")
        got._obj.value = len(data)
        return code


E71 = SerialParams(9600, 7, "E", 1)


class Pl2303PortTest(unittest.TestCase):
    def test_line_coding_for_the_truck_scale(self):
        self.assertEqual(line_coding(E71), bytes([0x80, 0x25, 0, 0, 0, 2, 7]))
        self.assertEqual(line_coding(SerialParams(1200, 8, "N", 2)), bytes([0xB0, 0x04, 0, 0, 2, 0, 8]))

    def test_setup_sends_line_coding_and_read_returns_bytes(self):
        lib = FakeLibusb(bulk=(0, b"\x0201"))
        port = Pl2303Port(E71, lib=lib)
        self.assertEqual(lib.coding, line_coding(E71))
        self.assertEqual(port.read(), b"\x0201")
        self.assertEqual(lib.bulk_endpoints, [0x83])

    def test_timeout_keeps_what_arrived(self):
        self.assertEqual(Pl2303Port(E71, lib=FakeLibusb(bulk=(-7, b"\x02"))).read(), b"\x02")
        self.assertEqual(Pl2303Port(E71, lib=FakeLibusb(bulk=(-7, b""))).read(), b"")

    def test_unplugged_raises_so_the_agent_reopens(self):
        with self.assertRaises(OSError):
            Pl2303Port(E71, lib=FakeLibusb(bulk=(-4, b""))).read()

    def test_cable_held_by_another_program_says_so(self):
        lib = FakeLibusb(claim=-3)
        with self.assertRaisesRegex(OSError, "別のプログラム"):
            Pl2303Port(E71, lib=lib)
        self.assertEqual((lib.closed, lib.exited), (1, 1))

    def test_setup_failure_gives_the_cable_back(self):
        """2 秒ごとに開き直すので、掴んだままだと次から全部「別のプログラム」になる（Codex の指摘 #1363）"""
        lib = FakeLibusb(line=-7)
        with self.assertRaisesRegex(OSError, "回線の設定に失敗"):
            Pl2303Port(E71, lib=lib)
        self.assertEqual((lib.released, lib.closed, lib.exited), (1, 1, 1))

    def test_never_writes_to_the_scale(self):
        with self.assertRaises(OSError):
            Pl2303Port(E71, lib=FakeLibusb()).write(b"T\r\n")

    def test_close_is_once(self):
        lib = FakeLibusb()
        port = Pl2303Port(E71, lib=lib)
        port.close()
        port.close()
        self.assertEqual((lib.released, lib.closed, lib.exited), (1, 1, 1))


class OpenPortTest(unittest.TestCase):
    def test_usb_name_goes_to_the_usb_port(self):
        with mock.patch("scale_agent.usb_pl2303.Pl2303Port", return_value="usb") as m:
            self.assertEqual(open_port(USB_PL2303, E71), "usb")
        m.assert_called_once_with(E71)

    def test_other_names_go_to_tty_and_raise_oserror_when_missing(self):
        with self.assertRaises(OSError):
            open_port("/nonexistent/port", E71)


if __name__ == "__main__":
    unittest.main()
