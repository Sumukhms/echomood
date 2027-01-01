import unittest
from datetime import datetime
from unittest.mock import patch
import mongomock
from catalog_moods import infer, predict, classify, learn


class MetadataTests(unittest.TestCase):
    def test_multilingual_and_ambiguous(self):
        for title, mood in [("ಜೋಗುಳ | ಲಾಲಿ ಹಾಡು", "sleepy"), ("वो दिन | प्रेम गीत", "romantic"),
                            ("தாலாட்டு", "sleepy"), ("DJ Remix", "party"), ("Study music", "focused")]:
            self.assertEqual(infer(title), [mood])
        for title in ("Happy Singh | New film", "Unknown", "Happy Birthday", "Sad song | DJ remix"):
            self.assertFalse(infer(title))

    def test_learning_blocks_names(self):
        rows = [dict(track_name=f"Name Disco {i}", channel_id=str(i%5),
                     mood_tags=["party"]) for i in range(200)]
        rules = learn(rows)
        self.assertEqual(rules, {"disco": "party"})
        self.assertEqual(predict("Disco version", rules)[0], ["party"])
        self.assertFalse(learn([{**r, "channel_id": "one"} for r in rows]))

    def test_scan_keeps_existing_and_unknown(self):
        db = mongomock.MongoClient().test
        for i, name in enumerate(["Remix", "Remix", "Unknown"]):
            db.discovery.insert_one(dict(key=f"yt:{i}", video_id=str(i), indexed_at=datetime.utcnow(),
                                         matched=True, track_name=name, mood_tags=["calm"] if i == 1 else []))
        def write(ops, **kwargs):
            return db.discovery.update_one(ops[0]._filter, ops[0]._doc)
        with patch.object(db.discovery, "bulk_write", side_effect=write):
            self.assertEqual(classify(db, True)[0]["updated"], 1)
            self.assertEqual(classify(db, True)[0]["updated"], 0)
        self.assertEqual([r["mood_tags"] for r in db.discovery.find()], [["party"], ["calm"], []])
