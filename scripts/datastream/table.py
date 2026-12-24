"""A Datastream game on this machine, played by whoever sits at the other end of the pipe (local.ts).

Runs the site's own rules engine and player views, from its published command (the wheel named by
https://datastream.cone.be/cli/latest.txt, unpacked where DATASTREAM_CLI says). Nothing goes online.

Reads one JSON line at a time: {"corp": deck, "runner": deck, "seed": s} starts a game, {"option": id} answers the
prompt. Answers each with the page of whoever decides next, as GET /games/{id} gives it: only what that player may see.
"""

import json
import os
import sys

sys.path.insert(0, os.environ["DATASTREAM_CLI"])

from netrunner.cards import Deck  # noqa: E402
from netrunner.cards.decktext import find_title  # noqa: E402
from netrunner.engine.autopass import pass_mark, pass_until_mark  # noqa: E402
from netrunner.session import act, log_entries, new_record  # noqa: E402
from netrunner.views import for_player, log_for_player  # noqa: E402
from netrunner.views.encounter import break_all_plan  # noqa: E402
from netrunner.views.logfacts import game_titles  # noqa: E402

# How the service starts a game (engine/autopass.py)
ORDERS = {
    "corp": {"repeat_windows": "skip", "repeat_after_idle_runs": "skip", "same_triggers": "auto", "futile_abilities": "skip"},
    "runner": {"same_triggers": "auto", "futile_abilities": "skip"},
}


def deck(d):
    ids = {t: find_title(t) for t in [d["identity"], *d["cards"]]}
    if missing := [t for t, i in ids.items() if i is None]:
        raise SystemExit(f"cards the site doesn't know: {missing}")
    return Deck(identity=ids[d["identity"]], cards={ids[t]: n for t, n in d["cards"].items()})


def page(doc, g, titles):
    side = g.pending.player if g.pending else "corp"
    return {"player": side, "over": g.over, "view": for_player(g, side), "log": log_for_player(log_entries(doc), side, titles)}


def answer(doc, g, option):
    """One answer, or one of the options that stand for several (passgo, breakall), as the service takes them."""
    side = g.pending.player
    kind, last = option.removeprefix("act:").split(":")[0], option.split(":")[-1]
    if kind == "passgo":
        g.standing_orders.setdefault(side, {})["jack_out_next"] = f"{last}@{pass_mark(g)}"
        option = "pass"
    elif kind == "passuntil":
        g.standing_orders.setdefault(side, {})["pass_until"] = f"ice@{pass_until_mark(g, g.frame(g.pending.fid).data)}"
        option = "pass"
    for step in break_all_plan(g, side, last) if kind == "breakall" else [option]:
        if g.pending and g.pending.player == side and g.pending.option(step):
            act(doc, g, side, step)


doc = g = titles = None
for line in sys.stdin:
    ask = json.loads(line)
    if "option" in ask:
        answer(doc, g, ask["option"])
    else:
        doc, g = new_record(deck(ask["corp"]), deck(ask["runner"]), ask["seed"], ORDERS)
        titles = game_titles(doc["setup"])
    print(json.dumps(page(doc, g, titles)), flush=True)
