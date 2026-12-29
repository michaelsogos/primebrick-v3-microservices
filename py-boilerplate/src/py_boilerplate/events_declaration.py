"""Emitted-event self-declaration — persisted verbatim in
service_registry.endpoints.events and served on /modules (never
access-filtered: it is a domain vocabulary, not a route surface).

The py_boilerplate emits nothing; on clone declare the subjects this
service publishes (e.g. `<code>.<noun>.<verb>`).
"""

BOILERPLATE_EVENTS = {
    "emits": [],
}
