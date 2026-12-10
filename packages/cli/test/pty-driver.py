"""Private test supervisor: application stdin is /dev/null; owner input uses its controlling PTY."""
import base64
import errno
import fcntl
import json
import os
import pty
import select
import signal
import sys
import termios

master, slave = pty.openpty()
out_read, out_write = os.pipe()
err_read, err_write = os.pipe()
pid = os.fork()
if pid == 0:
    os.setsid()
    fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
    os.dup2(slave, 0)
    os.dup2(slave, 1)
    os.dup2(err_write, 2)
    os.closerange(3, 4096)
    os.execv(sys.argv[1], sys.argv[1:])

os.close(out_write)
os.close(err_write)
streams = {master: "tty", out_read: "stdout", err_read: "stderr"}
control = b""

def event(value):
    os.write(4, (json.dumps(value) + "\n").encode())

try:
    while True:
        readable, _, _ = select.select([3, *streams], [], [], 0.02)
        for descriptor in readable:
            data = os.read(descriptor, 8192)
            if descriptor == 3:
                if not data:
                    os.killpg(pid, signal.SIGTERM)
                    continue
                control += data
                while b"\n" in control:
                    line, control = control.split(b"\n", 1)
                    command = json.loads(line)
                    if "input" in command:
                        os.write(master, (command["input"] + "\r").encode())
                    if "signal" in command:
                        os.killpg(pid, command["signal"])
            elif data:
                event({"stream": streams[descriptor], "data": base64.b64encode(data).decode()})
            else:
                streams.pop(descriptor, None)
        finished, status = os.waitpid(pid, os.WNOHANG)
        if finished:
            flags = termios.tcgetattr(slave)[3]
            event({"exit": os.waitstatus_to_exitcode(status), "restored": bool(flags & termios.ECHO) and bool(flags & termios.ICANON)})
            break
finally:
    for descriptor in [master, slave, out_read, err_read]:
        os.close(descriptor)
