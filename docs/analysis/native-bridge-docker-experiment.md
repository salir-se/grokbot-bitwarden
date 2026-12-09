# Synthetic native messaging experiment in Docker

On December 6, 2026, Chrome native messaging carried a synthetic metadata request from
an MV3 worker through a local host and matched the response to the request. The fixture
failed to isolate the native host from other processes running under the browser's OS
user. Canceling a request suppressed its result in the worker while the gateway still
completed the admitted operation.

The experiment ran as an unprivileged user in a disposable, offline Docker container
using Bun 1.4.5 and Chrome for Testing 159.0.8154.6. A synthetic extension, native host,
and Unix-socket gateway exchanged dummy readiness metadata. The experiment covered
transport behavior only. Production receiver isolation, Grok Bot, and Bitwarden approval
and signing were outside its scope.

| Check | Observation |
| --- | --- |
| Native messaging round trip | The MV3 worker received the gateway's dummy readiness response. |
| Chrome origin allowlist | Chrome refused a request from an extension origin absent from the registration. |
| Native message validation | The host rejected malformed, truncated, oversized, and unsupported messages before gateway admission. |
| Late response after cancellation | The worker kept the request canceled after the native response settled. The gateway still completed the operation. |
| Worker restart during a request | The replacement worker rejected the old handle and completed a fresh native call. |
| Missing native host registration | Chrome reported the bridge unavailable. |
| Same-user process isolation | A separate process under the browser's OS user reached the dummy gateway through the fixture host. Chrome's origin allowlist covered browser-mediated calls only. |

Any future native messaging profile needs an independently enforced process boundary
and a way to cancel admitted gateway work. Before using the bridge for privileged
operations, qualification should prove that the gateway refuses untrusted processes
and that cancellation reaches the operation before it can have an effect. The
project's protected native profile uses an independent Browser Host and verifies
receiver artifacts before enrollment. [Receiver enrollment and isolation design](../adr/0020-independent-receiver-enrollment-and-live-leases.md)
