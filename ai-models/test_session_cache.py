"""The in-memory session cache must never let a stale record outlive a change to it."""
import unittest

import mongomock

from database import MongoManager


def manager():
    m = MongoManager.__new__(MongoManager)  # no __init__: no real database connection
    m.client = mongomock.MongoClient()
    m.db = m.client["echomood_test"]
    m.users = m.db["users"]
    from threading import Lock
    m.registration_lock = Lock()
    return m


class SessionCacheTests(unittest.TestCase):
    def setUp(self):
        self.m = manager()
        self.assertTrue(self.m.register_user("alice", "a long enough password", "hash-1"))

    def test_repeat_reads_use_the_cache(self):
        first = self.m.session_account("alice")
        self.m.users.update_one({"username": "alice"}, {"$set": {"preferences": {"languages": ["Tamil"]}}})
        # A write that bypasses the app's own methods is only seen after the cache expires
        self.assertEqual(self.m.session_account("alice").get("preferences"), first.get("preferences"))

    def test_password_reset_revokes_old_sessions_immediately(self):
        before = self.m.session_account("alice").get("auth_version", "0")
        self.assertTrue(self.m.reset_password("alice", "a brand new long password", "hash-1"))
        after = self.m.session_account("alice").get("auth_version", "0")
        self.assertNotEqual(before, after)

    def test_profile_save_is_visible_immediately(self):
        self.m.session_account("alice")
        self.m.update_user_profile("alice", {"languages": ["Kannada"]}, True)
        account = self.m.session_account("alice")
        self.assertEqual(account["preferences"]["languages"], ["Kannada"])
        self.assertTrue(account["is_public"])

    def test_new_account_is_seen_after_a_cached_miss(self):
        self.assertIsNone(self.m.session_account("bob"))
        self.m.register_user("bob", "another long password", "hash-2")
        self.assertIsNotNone(self.m.session_account("bob"))

    def test_callers_cannot_change_the_cached_copy(self):
        self.m.update_user_profile("alice", {"languages": ["Hindi"]}, False)
        account = self.m.session_account("alice")
        account["preferences"]["languages"].append("Tampered")
        self.assertEqual(self.m.session_account("alice")["preferences"]["languages"], ["Hindi"])


if __name__ == "__main__":
    unittest.main()
