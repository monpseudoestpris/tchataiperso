import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient

from app.auth import hash_password
from app.config import Settings
from app.main import create_app
from app.models import Base, User


def _mock_youtube_http(title: str = "Conférence Architecture IA", author: str = "TechChannel"):
    watch_html = '<!DOCTYPE html><html><head><script>"INNERTUBE_API_KEY": "AIzaSySavedVidKey"</script></head><body></body></html>'
    innertube_json = {
        "videoDetails": {
            "title": title,
            "author": author,
            "lengthSeconds": "900",
            "shortDescription": "Description complète de test.",
        },
        "captions": {
            "playerCaptionsTracklistRenderer": {
                "captionTracks": [
                    {
                        "baseUrl": "https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=fr",
                        "languageCode": "fr",
                        "name": {"runs": [{"text": "Français"}]},
                    }
                ]
            }
        },
    }
    sub_xml = """<transcript>
        <text start="0.0" dur="3.0">Début du transcript intégral sauvegardé.</text>
        <text start="890.0" dur="4.0">Fin du transcript intégral sauvegardé.</text>
    </transcript>"""

    async def fake_get(url, **kwargs):
        url_str = str(url)
        if "watch" in url_str:
            return httpx.Response(200, text=watch_html, request=httpx.Request("GET", url_str))
        if "timedtext" in url_str:
            return httpx.Response(200, text=sub_xml, request=httpx.Request("GET", url_str))
        return httpx.Response(404, request=httpx.Request("GET", url_str))

    async def fake_post(url, **kwargs):
        return httpx.Response(200, json=innertube_json, request=httpx.Request("POST", str(url)))

    return fake_get, fake_post


class TestSavedVideosLibrary(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.user_a = f"vida_{uuid4().hex[:8]}"
        self.user_b = f"vidb_{uuid4().hex[:8]}"
        self.settings = Settings(
            _env_file=None,
            database_url=f"sqlite:///{self.tmp.name}/test_videos.db",
            app_data_dir=self.tmp.name,
            demo_mode=True,
        )
        self.app = create_app(self.settings)
        self.origin = self.settings.origins[0]
        Base.metadata.create_all(self.app.state.engine)
        with self.app.state.sessions() as db:
            db.add(User(username=self.user_a, password_hash=hash_password("password-vid-123"), is_admin=True))
            db.add(User(username=self.user_b, password_hash=hash_password("password-vid-456"), is_admin=False))
            db.commit()

        self.client_a = TestClient(self.app, base_url=self.origin, headers={"Origin": self.origin})
        self.client_b = TestClient(self.app, base_url=self.origin, headers={"Origin": self.origin})
        self.assertEqual(
            self.client_a.post("/api/auth/login", json={"username": self.user_a, "password": "password-vid-123"}).status_code,
            200,
        )
        self.assertEqual(
            self.client_b.post("/api/auth/login", json={"username": self.user_b, "password": "password-vid-456"}).status_code,
            200,
        )

    def tearDown(self):
        self.tmp.cleanup()

    def test_attach_url_auto_saves_video_and_supports_full_crud_and_isolation(self):
        fake_get, fake_post = _mock_youtube_http()
        with patch("httpx.AsyncClient.get", side_effect=fake_get), \
             patch("httpx.AsyncClient.post", side_effect=fake_post):
            att_res = self.client_a.post(
                "/api/attachments/url",
                json={"url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "save_to_library": True},
            )
            self.assertEqual(att_res.status_code, 201)
            att = att_res.json()
            saved_id = att["youtube_meta"]["saved_video_id"]
            self.assertTrue(saved_id)

        # List shows title, link, transcript stats
        list_res = self.client_a.get("/api/videos")
        self.assertEqual(list_res.status_code, 200)
        items = list_res.json()
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["title"], "Conférence Architecture IA")
        self.assertEqual(items[0]["url"], "https://www.youtube.com/watch?v=dQw4w9WgXcQ")
        self.assertTrue(items[0]["has_transcript"])
        self.assertNotIn("transcript_markdown", items[0])

        # Detail includes full transcript
        detail_res = self.client_a.get(f"/api/videos/{saved_id}")
        self.assertEqual(detail_res.status_code, 200)
        detail = detail_res.json()
        self.assertIn("Début du transcript intégral sauvegardé.", detail["transcript_markdown"])
        self.assertIn("Fin du transcript intégral sauvegardé.", detail["transcript_markdown"])

        # Isolation: user B cannot see or edit user A's video
        self.assertEqual(self.client_b.get("/api/videos").json(), [])
        self.assertEqual(self.client_b.get(f"/api/videos/{saved_id}").status_code, 404)
        self.assertEqual(self.client_b.delete(f"/api/videos/{saved_id}").status_code, 404)

        # Generate summary on stored transcript (demo mode)
        gen_res = self.client_a.post(
            f"/api/videos/{saved_id}/generate",
            json={"action": "summarize"},
        )
        self.assertEqual(gen_res.status_code, 200)
        gen_data = gen_res.json()
        self.assertTrue(gen_data["has_summary"])
        self.assertIn("Conférence Architecture IA", gen_data["summary_markdown"])
        self.assertEqual(len(gen_data["analyses"]), 1)

        # Patch title & add chat analysis
        patch_res = self.client_a.patch(
            f"/api/videos/{saved_id}",
            json={
                "title": "Mon Titre Personnalisé",
                "summary_markdown": "### Analyse critique\n- Point clé 1",
                "summary_action": "analyze",
            },
        )
        self.assertEqual(patch_res.status_code, 200)
        patched = patch_res.json()
        self.assertEqual(patched["title"], "Mon Titre Personnalisé")
        self.assertEqual(len(patched["analyses"]), 2)

        # Instant re-attach to chat without touching YouTube
        reattach_res = self.client_a.post(f"/api/videos/{saved_id}/attach")
        self.assertEqual(reattach_res.status_code, 201)
        reattached = reattach_res.json()
        self.assertEqual(reattached["youtube_meta"]["saved_video_id"], saved_id)
        self.assertIn("Mon Titre Personnalisé", reattached["filename"])

        # Delete
        del_res = self.client_a.delete(f"/api/videos/{saved_id}")
        self.assertEqual(del_res.status_code, 204)
        self.assertEqual(self.client_a.get("/api/videos").json(), [])

    def test_post_videos_direct_import_and_dedupe_upsert(self):
        fake_get, fake_post = _mock_youtube_http(title="Cours FastAPI", author="DevFr")
        with patch("httpx.AsyncClient.get", side_effect=fake_get), \
             patch("httpx.AsyncClient.post", side_effect=fake_post):
            res1 = self.client_a.post(
                "/api/videos",
                json={"url": "https://youtu.be/dQw4w9WgXcQ", "action": "summarize"},
            )
            self.assertEqual(res1.status_code, 201)
            vid1 = res1.json()
            self.assertTrue(vid1["has_summary"])

            # Re-importing the same video updates instead of duplicating
            res2 = self.client_a.post(
                "/api/videos",
                json={"url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "action": "key_points"},
            )
            self.assertEqual(res2.status_code, 201)
            vid2 = res2.json()
            self.assertEqual(vid2["id"], vid1["id"])
            self.assertEqual(len(self.client_a.get("/api/videos").json()), 1)
            self.assertEqual(len(vid2["analyses"]), 2)

            # Action combinée Résumer & Analyser
            res3 = self.client_a.post(
                f"/api/videos/{vid1['id']}/generate",
                json={"action": "summarize_and_analyze"},
            )
            self.assertEqual(res3.status_code, 200)
            vid3 = res3.json()
            self.assertEqual(vid3["summary_action"], "summarize_and_analyze")
            self.assertIn("Résumé & Analyse", vid3["summary_markdown"])

    def test_youtube_channel_resolve_subscribe_refresh_shorts_live_pending_and_cap(self):
        channel_id = "UCJulienFlotTest1234567890"
        handle_html = (
            '<html><head>'
            '<meta property="og:title" content="Julien Flot - YouTube">'
            '<meta property="og:image" content="https://yt3.googleusercontent.com/avatar.jpg">'
            f'<link rel="canonical" href="https://www.youtube.com/@julienflot">'
            '</head><body><script>var ytInitialData = {"metadata":{"channelMetadataRenderer":{"externalId":"'
            + channel_id
            + '"}}};</script></body></html>'
        )
        search_html = (
            '<html><body><script>var ytInitialData = {"contents":{"twoColumnSearchResultsRenderer":'
            '{"primaryContents":{"sectionListRenderer":{"contents":[{"itemSectionRenderer":{"contents":['
            '{"channelRenderer":{"channelId":"'
            + channel_id
            + '","title":{"simpleText":"Julien Flot"},"navigationEndpoint":{"browseEndpoint":{"canonicalBaseUrl":"/@julienflot"}},'
            + '"videoCountText":{"simpleText":"180 k abonnés"},"subscriberCountText":{"simpleText":"@julienflot"},'
            '"thumbnail":{"thumbnails":[{"url":"https://yt3.googleusercontent.com/avatar.jpg"}]},'
            '"descriptionSnippet":{"runs":[{"text":"Analyse technique bourse"}]}}}]}}]}}}}};</script></body></html>'
        )

        # Flux initial : 3 vidéos (1 normale récente, 1 short, 1 plus ancienne)
        atom_initial = f"""<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <yt:channelId>{channel_id}</yt:channelId>
  <title>Julien Flot</title>
  <link rel="alternate" href="https://www.youtube.com/channel/{channel_id}"/>
  <entry>
    <yt:videoId>vidInit0001</yt:videoId>
    <title>Analyse CAC40 et Or</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidInit0001"/>
    <published>2026-11-26T10:00:00+00:00</published>
  </entry>
  <entry>
    <yt:videoId>vidShort001</yt:videoId>
    <title>Short rapide</title>
    <link rel="alternate" href="https://www.youtube.com/shorts/vidShort001"/>
    <published>2026-11-25T10:00:00+00:00</published>
  </entry>
  <entry>
    <yt:videoId>vidOlder001</yt:videoId>
    <title>Ancienne vidéo ignorée au rattrapage</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidOlder001"/>
    <published>2026-11-20T10:00:00+00:00</published>
  </entry>
</feed>"""

        # 2e flux : 5 nouvelles vidéos + 1 live en cours + 1 vidéo sans sous-titres (pending) + 1 short par durée
        atom_refresh_1 = f"""<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <yt:channelId>{channel_id}</yt:channelId>
  <title>Julien Flot</title>
  <entry>
    <yt:videoId>vidLive0001</yt:videoId>
    <title>Live en cours</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidLive0001"/>
    <published>2026-11-26T18:00:00+00:00</published>
  </entry>
  <entry>
    <yt:videoId>vidPend0001</yt:videoId>
    <title>Live terminé sans sous-titres encore</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidPend0001"/>
    <published>2026-11-26T17:00:00+00:00</published>
  </entry>
  <entry>
    <yt:videoId>vidShortDur</yt:videoId>
    <title>Short 45s non tagué /shorts/</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidShortDur"/>
    <published>2026-11-26T16:30:00+00:00</published>
  </entry>
  <entry>
    <yt:videoId>vidNew00001</yt:videoId>
    <title>Nouvelle Vidéo 1</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidNew00001"/>
    <published>2026-11-26T16:00:00+00:00</published>
  </entry>
  <entry>
    <yt:videoId>vidNew00002</yt:videoId>
    <title>Nouvelle Vidéo 2</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidNew00002"/>
    <published>2026-11-26T15:00:00+00:00</published>
  </entry>
  <entry>
    <yt:videoId>vidNew00003</yt:videoId>
    <title>Nouvelle Vidéo 3</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidNew00003"/>
    <published>2026-11-26T14:00:00+00:00</published>
  </entry>
  <entry>
    <yt:videoId>vidNew00004</yt:videoId>
    <title>Nouvelle Vidéo 4 (au-delà du cap de 3)</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidNew00004"/>
    <published>2026-11-26T13:00:00+00:00</published>
  </entry>
  <entry>
    <yt:videoId>vidInit0001</yt:videoId>
    <title>Analyse CAC40 et Or</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidInit0001"/>
    <published>2026-11-26T10:00:00+00:00</published>
  </entry>
</feed>"""

        state = {"feed": atom_initial, "pending_ready": False}
        watch_html = '<!DOCTYPE html><html><head><script>"INNERTUBE_API_KEY": "AIzaSyChanTest"</script></head><body></body></html>'
        sub_xml = '<transcript><text start="15.0" dur="4.0">Point bourse important.</text></transcript>'

        async def fake_get(url, **kwargs):
            url_str = str(url)
            if "feeds/videos.xml" in url_str:
                return httpx.Response(200, text=state["feed"], request=httpx.Request("GET", url_str))
            if "results?search_query=" in url_str:
                return httpx.Response(200, text=search_html, request=httpx.Request("GET", url_str))
            if "/@julienflot" in url_str:
                return httpx.Response(200, text=handle_html, request=httpx.Request("GET", url_str))
            if "watch?v=" in url_str:
                return httpx.Response(200, text=watch_html, request=httpx.Request("GET", url_str))
            if "timedtext" in url_str:
                return httpx.Response(200, text=sub_xml, request=httpx.Request("GET", url_str))
            return httpx.Response(404, request=httpx.Request("GET", url_str))

        async def fake_post(url, json=None, **kwargs):
            vid = (json or {}).get("videoId") or "vidInit0001"
            if vid == "vidLive0001":
                payload = {
                    "videoDetails": {"title": "Live en cours", "author": "Julien Flot", "channelId": channel_id, "lengthSeconds": "0", "isLive": True},
                    "captions": {"playerCaptionsTracklistRenderer": {"captionTracks": []}},
                }
            elif vid == "vidPend0001" and not state["pending_ready"]:
                payload = {
                    "videoDetails": {"title": "Live terminé sans sous-titres encore", "author": "Julien Flot", "channelId": channel_id, "lengthSeconds": "1800"},
                    "captions": {"playerCaptionsTracklistRenderer": {"captionTracks": []}},
                }
            elif vid == "vidShortDur":
                payload = {
                    "videoDetails": {"title": "Short 45s", "author": "Julien Flot", "channelId": channel_id, "lengthSeconds": "45"},
                    "captions": {"playerCaptionsTracklistRenderer": {"captionTracks": [{"baseUrl": f"https://www.youtube.com/api/timedtext?v={vid}", "languageCode": "fr"}]}},
                }
            else:
                payload = {
                    "videoDetails": {"title": f"Titre {vid}", "author": "Julien Flot", "channelId": channel_id, "lengthSeconds": "720"},
                    "captions": {"playerCaptionsTracklistRenderer": {"captionTracks": [{"baseUrl": f"https://www.youtube.com/api/timedtext?v={vid}", "languageCode": "fr"}]}},
                }
            return httpx.Response(200, json=payload, request=httpx.Request("POST", str(url)))

        with patch("httpx.AsyncClient.get", side_effect=fake_get), \
             patch("httpx.AsyncClient.post", side_effect=fake_post):
            # 1. Résolution par nom libre et par @handle
            r_name = self.client_a.post("/api/videos/channels/resolve", json={"query": "Julien Flot"})
            self.assertEqual(r_name.status_code, 200)
            self.assertEqual(r_name.json()["candidates"][0]["channel_id"], channel_id)
            self.assertEqual(r_name.json()["candidates"][0]["subscribers"], "180 k abonnés")

            r_handle = self.client_a.post("/api/videos/channels/resolve", json={"query": "@julienflot"})
            self.assertEqual(r_handle.status_code, 200)
            self.assertEqual(r_handle.json()["candidates"][0]["channel_id"], channel_id)

            # 2. Abonnement avec initial_import_count=1 et action summarize_and_analyze
            sub_res = self.client_a.post(
                "/api/videos/channels",
                json={
                    "channel_id": channel_id,
                    "title": "Julien Flot",
                    "handle": "@julienflot",
                    "initial_import_count": 1,
                    "default_action": "summarize_and_analyze",
                    "exclude_shorts": True,
                },
            )
            self.assertEqual(sub_res.status_code, 201)
            sub_data = sub_res.json()
            self.assertEqual(len(sub_data["imported_videos"]), 1)
            init_vid = sub_data["imported_videos"][0]
            self.assertEqual(init_vid["video_id"], "vidInit0001")
            self.assertTrue(init_vid["is_unread"])
            self.assertTrue(init_vid["has_summary"])
            self.assertEqual(init_vid["summary_action"], "summarize_and_analyze")

            # Isolation utilisateur B
            self.assertEqual(self.client_b.get("/api/videos/channels").json(), [])
            self.assertEqual(self.client_b.delete(f"/api/videos/channels/{sub_data['channel']['id']}").status_code, 404)

            # Ouverture de la fiche -> efface is_unread
            detail_res = self.client_a.get(f"/api/videos/{init_vid['id']}")
            self.assertEqual(detail_res.status_code, 200)
            self.assertFalse(detail_res.json()["is_unread"])

            # 3. Actualisation avec 4 nouvelles vidéos + 1 live + 1 pending + 1 short par durée
            state["feed"] = atom_refresh_1
            ref1 = self.client_a.post("/api/videos/channels/refresh", json={})
            self.assertEqual(ref1.status_code, 200)
            ref1_data = ref1.json()
            self.assertEqual(ref1_data["new_videos_count"], 4)
            self.assertEqual(ref1_data["summarized_count"], 3)
            self.assertEqual(ref1_data["pending_transcript_count"], 1)

            by_vid = {v["video_id"]: v for v in ref1_data["new_videos"]}
            self.assertTrue(by_vid["vidNew00001"]["has_summary"])
            self.assertTrue(by_vid["vidNew00002"]["has_summary"])
            self.assertTrue(by_vid["vidNew00003"]["has_summary"])
            self.assertFalse(by_vid["vidNew00004"]["has_summary"])
            self.assertTrue(by_vid["vidNew00004"]["has_transcript"])
            self.assertNotIn("vidShortDur", by_vid)
            self.assertNotIn("vidLive0001", by_vid)
            self.assertNotIn("vidPend0001", by_vid)

            # 4. Dès que les sous-titres de vidPend0001 apparaissent, le refresh suivant l'importe et le résume
            state["pending_ready"] = True
            ref2 = self.client_a.post("/api/videos/channels/refresh", json={})
            self.assertEqual(ref2.status_code, 200)
            ref2_data = ref2.json()
            self.assertEqual(ref2_data["new_videos_count"], 1)
            self.assertEqual(ref2_data["new_videos"][0]["video_id"], "vidPend0001")
            self.assertTrue(ref2_data["new_videos"][0]["has_summary"])

    def test_youtube_channel_backfill_x_latest_videos_skips_shorts_and_existing(self):
        channel_id = "UCBackfillTest123456789012"
        atom_feed = f"""<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
  <yt:channelId>{channel_id}</yt:channelId>
  <title>Julien Flot</title>
  <entry>
    <yt:videoId>vidBack0001</yt:videoId>
    <title>Vidéo Récente 1</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidBack0001"/>
    <published>2026-11-27T08:00:00+00:00</published>
  </entry>
  <entry>
    <yt:videoId>vidBackShrt</yt:videoId>
    <title>Short intercalé</title>
    <link rel="alternate" href="https://www.youtube.com/shorts/vidBackShrt"/>
    <published>2026-11-26T08:00:00+00:00</published>
  </entry>
  <entry>
    <yt:videoId>vidBack0002</yt:videoId>
    <title>Vidéo Précédente 2</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidBack0002"/>
    <published>2026-11-25T08:00:00+00:00</published>
  </entry>
  <entry>
    <yt:videoId>vidBack0003</yt:videoId>
    <title>Vidéo Précédente 3</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidBack0003"/>
    <published>2026-11-24T08:00:00+00:00</published>
  </entry>
</feed>"""
        watch_html = '<html><head><script>"INNERTUBE_API_KEY": "AIzaSyBackfillKey"</script></head></html>'
        sub_xml = '<transcript><text start="10.0" dur="3.0">Contenu analyse boursière.</text></transcript>'

        async def fake_get(url, **kwargs):
            u = str(url)
            if "feeds/videos.xml" in u:
                return httpx.Response(200, text=atom_feed, request=httpx.Request("GET", u))
            if "watch?v=" in u:
                return httpx.Response(200, text=watch_html, request=httpx.Request("GET", u))
            if "timedtext" in u:
                return httpx.Response(200, text=sub_xml, request=httpx.Request("GET", u))
            return httpx.Response(404, request=httpx.Request("GET", u))

        async def fake_post(url, json=None, **kwargs):
            vid = (json or {}).get("videoId") or "vidBack0001"
            payload = {
                "videoDetails": {"title": f"Titre {vid}", "author": "Julien Flot", "channelId": channel_id, "lengthSeconds": "800"},
                "captions": {"playerCaptionsTracklistRenderer": {"captionTracks": [{"baseUrl": f"https://www.youtube.com/api/timedtext?v={vid}", "languageCode": "fr"}]}},
            }
            return httpx.Response(200, json=payload, request=httpx.Request("POST", str(url)))

        with patch("httpx.AsyncClient.get", side_effect=fake_get), \
             patch("httpx.AsyncClient.post", side_effect=fake_post):
            sub_res = self.client_a.post(
                "/api/videos/channels",
                json={"channel_id": channel_id, "title": "Julien Flot", "initial_import_count": 1},
            )
            self.assertEqual(sub_res.status_code, 201)
            ch_db_id = sub_res.json()["channel"]["id"]
            first_vid_id = sub_res.json()["imported_videos"][0]["id"]

            # Marquer la première vidéo comme lue
            self.assertEqual(self.client_a.get(f"/api/videos/{first_vid_id}").status_code, 200)

            # Une vidéo importée via /api/attachments/url récupère aussi son channel_id
            att_res = self.client_a.post(
                "/api/attachments/url",
                json={"url": "https://www.youtube.com/watch?v=vidBack0003", "save_to_library": True},
            )
            self.assertEqual(att_res.status_code, 201)
            att_saved_id = att_res.json()["youtube_meta"]["saved_video_id"]
            att_detail = self.client_a.get(f"/api/videos/{att_saved_id}").json()
            self.assertEqual(att_detail["channel_id"], channel_id)

            # Isolation user B
            self.assertEqual(
                self.client_b.post(f"/api/videos/channels/{ch_db_id}/backfill", json={"count": 3}).status_code,
                404,
            )

            # Rattrapage des 3 dernières vidéos : saute le Short, conserve vidBack0001 sans re-générer, importe #2 et #3
            back_res = self.client_a.post(
                f"/api/videos/channels/{ch_db_id}/backfill",
                json={"count": 3},
            )
            self.assertEqual(back_res.status_code, 200)
            data = back_res.json()
            self.assertEqual(data["requested_count"], 3)
            self.assertEqual(data["already_present_count"], 1)
            self.assertEqual(data["imported_count"], 2)
            self.assertEqual(data["summarized_count"], 2)
            vids = {v["video_id"]: v for v in data["videos"]}
            self.assertEqual(set(vids.keys()), {"vidBack0001", "vidBack0002", "vidBack0003"})
            self.assertFalse(vids["vidBack0001"]["is_unread"])
            self.assertTrue(vids["vidBack0002"]["is_unread"])
            self.assertTrue(vids["vidBack0003"]["is_unread"])

    def test_youtube_channel_backfill_completes_rss_shorts_via_lockup_videos_tab(self):
        channel_id = "UCShortsHeavyChan1234567"
        atom_feed = f"""<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
  <yt:channelId>{channel_id}</yt:channelId>
  <title>Thami Kabbaj</title>
  <entry><yt:videoId>shrtOnly001</yt:videoId><title>Short 1</title><link rel="alternate" href="https://www.youtube.com/shorts/shrtOnly001"/></entry>
  <entry><yt:videoId>longVid0001</yt:videoId><title>Longue RSS 1</title><link rel="alternate" href="https://www.youtube.com/watch?v=longVid0001"/></entry>
  <entry><yt:videoId>shrtOnly002</yt:videoId><title>Short 2</title><link rel="alternate" href="https://www.youtube.com/shorts/shrtOnly002"/></entry>
  <entry><yt:videoId>longVid0002</yt:videoId><title>Longue RSS 2</title><link rel="alternate" href="https://www.youtube.com/watch?v=longVid0002"/></entry>
</feed>"""
        videos_tab_html = (
            '<html><body><script>var ytInitialData = {"contents":{"twoColumnBrowseResultsRenderer":{"tabs":['
            '{"tabRenderer":{"content":{"richGridRenderer":{"contents":['
            '{"richItemRenderer":{"content":{"lockupViewModel":{"contentId":"longVid0001","contentType":"LOCKUP_CONTENT_TYPE_VIDEO","metadata":{"lockupMetadataViewModel":{"title":{"content":"Longue RSS 1"}}}}}}},'
            '{"richItemRenderer":{"content":{"lockupViewModel":{"contentId":"longVid0002","contentType":"LOCKUP_CONTENT_TYPE_VIDEO","metadata":{"lockupMetadataViewModel":{"title":{"content":"Longue RSS 2"}}}}}}},'
            '{"richItemRenderer":{"content":{"lockupViewModel":{"contentId":"longVid0003","contentType":"LOCKUP_CONTENT_TYPE_VIDEO","metadata":{"lockupMetadataViewModel":{"title":{"content":"Longue Tab 3"}}}}}}},'
            '{"richItemRenderer":{"content":{"lockupViewModel":{"contentId":"longVid0004","contentType":"LOCKUP_CONTENT_TYPE_VIDEO","metadata":{"lockupMetadataViewModel":{"title":{"content":"Longue Tab 4"}}}}}}}'
            ']}}}}]}}};</script></body></html>'
        )
        watch_html = '<html><head><script>"INNERTUBE_API_KEY": "AIzaSyLockupKey"</script></head></html>'
        sub_xml = '<transcript><text start="5.0" dur="3.0">Contenu complet.</text></transcript>'

        async def fake_get(url, **kwargs):
            u = str(url)
            if "feeds/videos.xml" in u:
                return httpx.Response(200, text=atom_feed, request=httpx.Request("GET", u))
            if f"/channel/{channel_id}/videos" in u:
                return httpx.Response(200, text=videos_tab_html, request=httpx.Request("GET", u))
            if "watch?v=" in u:
                return httpx.Response(200, text=watch_html, request=httpx.Request("GET", u))
            if "timedtext" in u:
                return httpx.Response(200, text=sub_xml, request=httpx.Request("GET", u))
            return httpx.Response(404, request=httpx.Request("GET", u))

        async def fake_post(url, json=None, **kwargs):
            vid = (json or {}).get("videoId") or "longVid0001"
            payload = {
                "videoDetails": {"title": f"Titre {vid}", "author": "Thami Kabbaj", "channelId": channel_id, "lengthSeconds": "900"},
                "captions": {"playerCaptionsTracklistRenderer": {"captionTracks": [{"baseUrl": f"https://www.youtube.com/api/timedtext?v={vid}", "languageCode": "fr"}]}},
            }
            return httpx.Response(200, json=payload, request=httpx.Request("POST", str(url)))

        with patch("httpx.AsyncClient.get", side_effect=fake_get), \
             patch("httpx.AsyncClient.post", side_effect=fake_post):
            sub_res = self.client_a.post(
                "/api/videos/channels",
                json={"channel_id": channel_id, "title": "Thami Kabbaj", "initial_import_count": 4},
            )
            self.assertEqual(sub_res.status_code, 201)
            imported = {v["video_id"] for v in sub_res.json()["imported_videos"]}
            self.assertEqual(imported, {"longVid0001", "longVid0002", "longVid0003", "longVid0004"})


if __name__ == "__main__":
    unittest.main()
