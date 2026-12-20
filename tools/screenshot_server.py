"""Local-only screenshot harness; never used by the production server."""
import math
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'server'))
from flask import abort, request
from app import app
from game import MANAGER, now_ms, safe_send


@app.post('/__screenshots/stage')
def stage():
    data = request.get_json()
    room = MANAGER.get(data['room'])
    if not room or not room.track:
        abort(404)
    with room.lock:
        tr = room.track
        if data.get('results'):
            # Sample finish times make this repeatable without waiting for three laps.
            for i, racer in enumerate(room.racers):
                racer.finished = True
                racer.finish_time = 98000 + i * 2700
                racer.lap = tr.laps
            room.first_finish = now_ms()
        else:
            s = float(data['s']) % tr.L
            for i, (pid, meta) in enumerate(room.players.items()):
                r = meta['racer']
                r.s = (s - i * 4) % tr.L
                r.lat = 0
                r.x, r.z = tr.point_at(r.s)
                tx, tz = tr.tangent_at(r.s)
                r.h = math.atan2(tx, tz)
                r.sp = 0
                r.hint = None
                if data.get('item'):
                    r.item = 'rocket'
                safe_send(meta['ws'], {'t': 'correction', 'x': r.x, 'z': r.z, 'h': r.h})
            for i, bot in enumerate(room.bots):
                bot.s = (s + 7 + i * 4) % tr.L
                bot.lat = 0
                bot.x, bot.z = tr.point_at(bot.s)
                bot.speed = 0
    return {'ok': True}


if __name__ == '__main__':
    app.run(host='127.0.0.1', port=int(os.environ['SCREENSHOT_PORT']), threaded=True, debug=False)
