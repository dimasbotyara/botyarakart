import math
import unittest
from server.game import Track, Room, Racer, load_track


class TrackTests(unittest.TestCase):
    def test_tracks_are_closed_and_have_consistent_speed_limits(self):
        for name in ('city', 'circuit'):
            tr = Track(load_track(name))
            self.assertEqual(tr.n, len(tr.vlim))
            self.assertLess(max(math.dist(tr.pts[i], tr.pts[(i + 1) % tr.n])
                                for i in range(tr.n)), 2)
            self.assertEqual(len(tr.spawns), 8)
            self.assertTrue(all(0 <= s < tr.L for s, _ in tr.spawns + tr.items))

    def test_city_districts_cover_lap_in_order(self):
        tr = Track(load_track('city'))
        districts = tr.data['districts']
        self.assertEqual(len(districts), 5)
        self.assertEqual(districts[0]['s0'], 0)
        for a, b in zip(districts, districts[1:]):
            self.assertLess(a['s0'], a['s1'])
            self.assertEqual(a['s1'], b['s0'])
        self.assertAlmostEqual(districts[-1]['s1'], tr.L, delta=.1)

    def test_bot_heading_follows_track(self):
        tr = Track(load_track('city'))
        room = Room('TEST')
        bot = Racer('bot', 'Bot', 'kart-oobi', is_bot=True)
        room.racers = [bot]
        bot.s = 50
        bot.item_timer = 100
        bot.h = -99
        room.sim_bot(bot, tr, 1 / 30, 1000, [])
        tx, tz = tr.tangent_at(bot.s)
        self.assertAlmostEqual(bot.h, math.atan2(tx, tz))

    def test_results_rows_sort_dnf_by_lap_and_distance(self):
        tr = Track(load_track('circuit'))
        room = Room('TEST')
        room.track = tr
        r1 = Racer('p1', 'Lap0End', 'kart-oobi')
        r1.lap, r1.s = 0, tr.L - 5
        r2 = Racer('p2', 'Lap2Start', 'kart-oodi')
        r2.lap, r2.s = 2, 10
        r3 = Racer('p3', 'Finished', 'kart-ooli')
        r3.finished, r3.finish_time = True, 55000
        room.racers = [r1, r2, r3]
        rows = room.results_rows(60000)
        self.assertEqual([r['id'] for r in rows], ['p3', 'p2', 'p1'])

    def test_finished_bot_stays_parked(self):
        tr = Track(load_track('circuit'))
        room = Room('TEST')
        room.track = tr
        bot = Racer('bot', 'Bot', 'kart-oobi', is_bot=True)
        bot.s = 100
        bot.x, bot.z = tr.point_at(bot.s, 0.0)
        room.park_finished(bot)
        parked = (bot.x, bot.z)
        bot.finished = True
        room.sim_bot(bot, tr, 1 / 30, 1000, [])
        self.assertEqual((bot.x, bot.z), parked)


if __name__ == '__main__':
    unittest.main()
