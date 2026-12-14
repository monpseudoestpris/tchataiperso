"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Mic, Play, Square } from "lucide-react";
import { ResilientAudioOutbox } from "@/lib/flashback/audioChunkOutbox";
import type { CourseMode } from "@/lib/flashback/localFirstStore";
import styles from "./AudioRecorderPanel.module.css";

const CHUNK_TIMESLICE_MS = 30_000;

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function makeRecordingId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `rec-${Date.now()}`;
}

export interface AudioRecorderPanelProps {
  themeId: string;
  courseMode: CourseMode;
  nativeLanguage: string;
  targetLanguage: string | null;
  userId?: string | null;
  outbox?: ResilientAudioOutbox;
  onLectureFinalized: (courseId: string) => void;
  onRecordingStateChange?: (recording: boolean) => void;
  onError: (msg: string) => void;
}

export function AudioRecorderPanel({
  themeId,
  courseMode,
  nativeLanguage,
  targetLanguage,
  userId,
  outbox: externalOutbox,
  onLectureFinalized,
  onRecordingStateChange,
  onError,
}: AudioRecorderPanelProps) {
  const outboxRef = useRef<ResilientAudioOutbox | null>(null);
  const ownedOutboxRef = useRef<ResilientAudioOutbox | null>(null);

  useEffect(() => {
    if (externalOutbox) {
      if (ownedOutboxRef.current) {
        const previousOwned = ownedOutboxRef.current;
        ownedOutboxRef.current = null;
        void previousOwned.dispose();
      }
      outboxRef.current = externalOutbox;
      return;
    }

    const created = new ResilientAudioOutbox({ userId });
    ownedOutboxRef.current = created;
    outboxRef.current = created;

    return () => {
      if (ownedOutboxRef.current === created) {
        ownedOutboxRef.current = null;
      }
      if (outboxRef.current === created) {
        outboxRef.current = null;
      }
      void created.dispose();
    };
  }, [externalOutbox, userId]);

  const getOrCreateOutbox = useCallback((): ResilientAudioOutbox => {
    if (externalOutbox) {
      outboxRef.current = externalOutbox;
      return externalOutbox;
    }
    if (outboxRef.current) {
      return outboxRef.current;
    }
    const created = new ResilientAudioOutbox({ userId });
    ownedOutboxRef.current = created;
    outboxRef.current = created;
    return created;
  }, [externalOutbox, userId]);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recordingIdRef = useRef<string>("");
  const chunkCounterRef = useRef<number>(0);

  const [lectureTitle, setLectureTitle] = useState("Cours magistral enregistré");
  const [isRecording, setIsRecording] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [chunkStats, setChunkStats] = useState({ localCount: 0, uploadedCount: 0 });

  useEffect(() => {
    onRecordingStateChange?.(isRecording);
  }, [isRecording, onRecordingStateChange]);

  useEffect(() => {
    if (!isRecording) {
      return;
    }
    const timer = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1_000);
    return () => clearInterval(timer);
  }, [isRecording]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function startCapture() {
    if (isRecording || isFinalizing) {
      return;
    }
    try {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        throw new Error("Capture microphone non supportée dans ce navigateur.");
      }
      const activeOutbox = getOrCreateOutbox();
      const mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = mediaStream;
      recordingIdRef.current = makeRecordingId();
      chunkCounterRef.current = 0;
      setElapsedSec(0);
      setChunkStats({ localCount: 0, uploadedCount: 0 });

      const mimeType =
        typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";
      const rec = mimeType
        ? new MediaRecorder(mediaStream, { mimeType })
        : new MediaRecorder(mediaStream);

      rec.ondataavailable = (ev: BlobEvent) => {
        if (!ev.data || ev.data.size === 0) {
          return;
        }
        const idx = chunkCounterRef.current;
        chunkCounterRef.current += 1;
        void ev.data.arrayBuffer().then(async (buf) => {
          const targetOutbox = outboxRef.current ?? activeOutbox;
          const stats = await targetOutbox.saveAndQueueChunk({
            recording_id: recordingIdRef.current,
            chunk_index: idx,
            start_offset_seconds: idx * (CHUNK_TIMESLICE_MS / 1_000),
            duration_seconds: CHUNK_TIMESLICE_MS / 1_000,
            mime_type: ev.data.type || "audio/webm",
            bytes: new Uint8Array(buf),
          });
          setChunkStats(stats);
        });
      };

      recorderRef.current = rec;
      rec.start(CHUNK_TIMESLICE_MS);
      setIsRecording(true);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Impossible de démarrer le microphone.");
    }
  }

  async function stopAndFinalize() {
    const rec = recorderRef.current;
    if (!rec) {
      return;
    }
    const activeOutbox = getOrCreateOutbox();
    setIsFinalizing(true);
    try {
      await new Promise<void>((resolve) => {
        rec.addEventListener("stop", () => resolve(), { once: true });
        rec.stop();
      });
      streamRef.current?.getTracks().forEach((t) => t.stop());
      setIsRecording(false);

      // Laisse la dernière promesse ondataavailable s'enregistrer dans IndexedDB
      await new Promise((r) => setTimeout(r, 150));

      const result = await activeOutbox.finalizeLecture({
        recording_id: recordingIdRef.current,
        title: lectureTitle.trim() || "Cours enregistré",
        theme_id: themeId,
        course_mode: courseMode,
        native_language: nativeLanguage,
        target_language: courseMode === "language" ? targetLanguage : null,
      });
      onLectureFinalized(result.course_id);
    } catch (err) {
      onError(
        err instanceof Error
          ? err.message
          : "Enregistrement gardé en local ; réessaie dès le retour réseau.",
      );
    } finally {
      setIsFinalizing(false);
    }
  }

  return (
    <section className={styles.recorderBar} aria-label="Dictée et capture vocale résiliente">
      <div className={styles.controlsRow}>
        <input
          className={styles.titleInput}
          value={lectureTitle}
          onChange={(e) => setLectureTitle(e.target.value)}
          disabled={isRecording || isFinalizing}
          aria-label="Titre de l'enregistrement vocal"
        />
        <span className={styles.statPill}>{formatClock(elapsedSec)}</span>
        <span className={styles.statPill}>
          <CheckCircle2 size={13} strokeWidth={1.75} style={{ verticalAlign: "middle" }} />{" "}
          Segments 30s : {chunkStats.localCount} local · {chunkStats.uploadedCount} serveur
        </span>
      </div>

      <div className={styles.controlsRow}>
        {!isRecording ? (
          <button
            type="button"
            className={styles.recordBtn}
            onClick={() => void startCapture()}
            disabled={isFinalizing}
          >
            <Mic size={16} strokeWidth={1.75} />
            {isFinalizing ? "Transcription & chapitrage..." : "Enregistrer (amphi / note vocale)"}
          </button>
        ) : (
          <button
            type="button"
            className={styles.stopBtn}
            onClick={() => void stopAndFinalize()}
            disabled={isFinalizing}
          >
            <Square size={15} strokeWidth={1.75} />
            Terminer & structurer le cours
          </button>
        )}
      </div>
    </section>
  );
}

interface TimestampAnchorItem {
  anchor_code: string;
  timestamp_seconds: number;
  excerpt: string;
}

export function SyncedLectureAudioPlayer({
  courseId,
  rawAudioUrl,
  sourceId = null,
}: {
  courseId: string;
  rawAudioUrl: string;
  sourceId?: string | null;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [anchors, setAnchors] = useState<TimestampAnchorItem[]>([]);

  useEffect(() => {
    const ctrl = new AbortController();
    const qs = sourceId ? `?source_id=${encodeURIComponent(sourceId)}` : "";
    fetch(`/api/flashback/audio/courses/${courseId}/timestamps${qs}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : { anchors: [] }))
      .then((data: { anchors?: TimestampAnchorItem[] }) => {
        setAnchors(data.anchors ?? []);
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [courseId, sourceId]);

  function jumpToTimestamp(seconds: number) {
    const el = audioRef.current;
    if (!el) {
      return;
    }
    el.currentTime = Math.max(0, seconds);
    void el.play().catch(() => undefined);
  }

  return (
    <div className={styles.playerBox}>
      <audio ref={audioRef} controls preload="metadata" src={rawAudioUrl} className={styles.audioEl} />
      {anchors.length > 0 && (
        <ul className={styles.anchorList} aria-label="Horodatages synchronisés avec le cours">
          {anchors.map((anc) => (
            <li key={anc.anchor_code}>
              <button
                type="button"
                className={styles.anchorJumpBtn}
                onClick={() => jumpToTimestamp(anc.timestamp_seconds)}
              >
                <span className={styles.timeBadge}>
                  <Play size={12} strokeWidth={1.75} style={{ verticalAlign: "middle" }} />{" "}
                  {formatClock(anc.timestamp_seconds)}
                </span>
                <span>{anc.excerpt}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
