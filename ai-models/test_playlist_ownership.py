import unittest

from mongita import MongitaClientMemory

from database import MongoManager


class PlaylistOwnershipTests(unittest.TestCase):
    def setUp(self):
        self.store = MongoManager.__new__(MongoManager)
        self.store.client = MongitaClientMemory()
        self.store.playlists = self.store.client["echomood_test"]["playlists"]
        self.playlist_id = str(self.store.create_playlist("owner", "Private mix"))
        self.track = {"file_url": "https://example.com/preview.mp3"}
        self.assertTrue(self.store.add_track_to_playlist("owner", self.playlist_id, self.track))

    def test_fallback_applies_ownership_to_every_mutation(self):
        store, playlist_id = self.store, self.playlist_id
        self.assertFalse(store.add_track_to_playlist("other", playlist_id, self.track))
        self.assertFalse(store.remove_track_from_playlist("other", playlist_id, self.track["file_url"]))
        self.assertEqual(store.reorder_playlist("other", playlist_id, []).matched_count, 0)
        self.assertEqual(store.update_playlist_name("other", playlist_id, "Renamed").matched_count, 0)
        self.assertIsNone(store.toggle_playlist_pin("other", playlist_id))
        self.assertEqual(store.delete_playlist("other", playlist_id).deleted_count, 0)

        playlist, = store.get_user_playlists("owner")
        self.assertEqual(playlist["name"], "Private mix")
        self.assertEqual(playlist["tracks"][0]["file_url"], self.track["file_url"])
        self.assertTrue(store.remove_track_from_playlist("owner", playlist_id, self.track["file_url"]))
        self.assertEqual(store.delete_playlist("owner", playlist_id).deleted_count, 1)
