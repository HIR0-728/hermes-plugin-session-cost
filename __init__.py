"""session-cost: per-session and total spend in the Hermes Desktop sidebar (desktop/plugin.js).

The data comes from the app's own session list (read-only); there is no backend. register() exists
so the Python loader accepts the package.
"""


def register(ctx):  # noqa: ARG001 - nothing agent-side to register
    return None
