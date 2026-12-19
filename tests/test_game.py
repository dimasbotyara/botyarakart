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


if __name__ == '__main__':
    unittest.main()
