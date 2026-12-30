use super::{MemoryState, Reminder, REMINDER_CAP};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::State;

const PLAN: &str = include_str!("../../../../integrations/skills/lingxi-health/assets/plan.json");
const PREFIX: &str = "health:";
const DAY: u64 = 86_400_000;
const MINUTE_MS: u64 = 60_000;
/// An idle gap of 20+ minutes without AI interactions counts as a natural break and starts a new session.
const SESSION_BREAK_MS: u64 = 20 * MINUTE_MS;
/// Minimum cooldown between automatic wellness nudges so the companion stays gentle and never nags.
const NUDGE_COOLDOWN_MS: u64 = 25 * MINUTE_MS;
/// Retain up to 24 hours of lightweight interaction timestamps (no prompt/content text is ever stored).
const EVENT_RETENTION_MS: u64 = DAY;
const EVENT_CAP: usize = 512;

#[derive(Deserialize)]
struct Entry {
    time: String,
    text: String,
    en: String,
}

// Resolve local wall-clock times in the webview. Content, ownership and recurrence
// are controlled here, so a failed installation cannot replace personal reminders.
fn apply(items: &mut Vec<Reminder>, times: Option<Vec<u64>>, now: u64, english: bool) -> Result<(), String> {
    let mut next = Vec::new();
    if let Some(times) = times {
        let plan: Vec<Entry> = serde_json::from_str(PLAN).map_err(|e| e.to_string())?;
        if times.len() != plan.len() || times.iter().any(|&t| t <= now || t > now + DAY + 3_600_000)
        {
            return Err("计划时间已变化，请重试".into());
        }
        let other = items
            .iter()
            .filter(|r| !r.done && !r.id.starts_with(PREFIX))
            .count();
        if other + plan.len() > REMINDER_CAP {
            return Err("日程已满，请先清理不需要的提醒".into());
        }
        for (entry, due) in plan.into_iter().zip(times) {
            next.push(Reminder {
                id: format!("{PREFIX}{}", entry.time),
                text: if english { entry.en } else { entry.text },
                due,
                done: false,
                mood: "focused".into(),
                repeat_every_minutes: 1440,
                from: "灵犀健康".into(),
            });
        }
    }
    items.retain(|r| !r.id.starts_with(PREFIX) && (!r.done || next.is_empty()));
    items.extend(next);
    Ok(())
}

// Avoid a burst of missed breaks after a night away. Personal reminders
// keep the existing catch-up behavior. next_due keeps the original cadence.
pub(super) fn skip_missed(items: &mut [Reminder], now: u64) {
    for item in items {
        if item.id.starts_with(PREFIX) && now.saturating_sub(item.due) > 30 * 60_000 {
            item.due = super::next_due(item.due, 1440, now);
        }
    }
}

#[tauri::command]
pub fn set_health_plan(
    state: State<'_, MemoryState>,
    times: Option<Vec<u64>>,
    language: Option<String>,
) -> Result<(), String> {
    apply(
        &mut state.reminders.lock().unwrap(),
        times,
        super::now_millis(),
        language.as_deref() == Some("en"),
    )?;
    state.persist_reminders();
    Ok(())
}

// --- Adaptive AI usage telemetry & wellness inference ---------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize)]
struct InteractionSample {
    at: u64,
    #[serde(default)]
    kind: String,
    state: String,
    mood: String,
    #[serde(default = "default_intensity")]
    intensity: u8,
}

fn default_intensity() -> u8 {
    1
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WellnessRecommendation {
    pub kind: &'static str,
    pub title: &'static str,
    pub reason: String,
    pub suggested_say: &'static str,
    pub mood: &'static str,
    pub action: &'static str,
    pub urgency: &'static str,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DynamicPlanItem {
    pub kind: &'static str,
    pub title: &'static str,
    pub timing_label: String,
    pub predicted_clock: String,
    pub due_in_minutes: u64,
    pub reason: String,
    pub suggested_say: &'static str,
    pub priority: &'static str,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WellnessSnapshot {
    pub continuous_active_minutes: u64,
    pub today_active_minutes: u64,
    pub interactions_last_15m: usize,
    pub interactions_last_60m: usize,
    pub interactions_today: usize,
    pub recent_failures_last_20m: usize,
    pub frustrated_streak: usize,
    pub avg_turn_interval_minutes: Option<f64>,
    pub dominant_work_kind: Option<String>,
    pub workload_score: u32,
    pub predicted_break_at: Option<u64>,
    pub local_hour: u32,
    pub cadence: &'static str,
    pub risk_level: &'static str,
    pub cooldown_remaining_minutes: u64,
    pub should_nudge_now: bool,
    pub last_nudge_kind: Option<String>,
    pub last_nudge_at: Option<u64>,
    pub rhythm_summary: String,
    pub primary_recommendation: Option<WellnessRecommendation>,
    pub recommendations: Vec<WellnessRecommendation>,
    pub dynamic_plan: Vec<DynamicPlanItem>,
}

#[derive(Default, Clone, Serialize, Deserialize)]
struct TrackerInner {
    day_key: u64,
    session_start_at: Option<u64>,
    last_event_at: Option<u64>,
    today_accumulated_ms: u64,
    away_since: Option<u64>,
    last_nudge_at: Option<u64>,
    last_nudge_kind: Option<String>,
    events: Vec<InteractionSample>,
}

#[derive(Default)]
pub struct WellnessTracker {
    inner: Mutex<TrackerInner>,
    path: Option<PathBuf>,
}

/// Convert Unix milliseconds into `(local_day_key, local_hour, local_minute)` without pulling extra crates.
#[cfg(unix)]
fn local_time_parts(now_ms: u64) -> (u64, u32, u32) {
    #[repr(C)]
    struct Tm {
        tm_sec: i32,
        tm_min: i32,
        tm_hour: i32,
        tm_mday: i32,
        tm_mon: i32,
        tm_year: i32,
        tm_wday: i32,
        tm_yday: i32,
        tm_isdst: i32,
        tm_gmtoff: isize,
        tm_zone: *const i8,
    }
    extern "C" {
        fn localtime_r(timep: *const isize, result: *mut Tm) -> *mut Tm;
    }
    let secs = (now_ms / 1000) as isize;
    let mut tm = Tm {
        tm_sec: 0,
        tm_min: 0,
        tm_hour: 0,
        tm_mday: 1,
        tm_mon: 0,
        tm_year: 70,
        tm_wday: 0,
        tm_yday: 0,
        tm_isdst: 0,
        tm_gmtoff: 0,
        tm_zone: std::ptr::null(),
    };
    unsafe {
        if !localtime_r(&secs, &mut tm).is_null() {
            let y = (tm.tm_year + 1900).max(0) as u64;
            let m = (tm.tm_mon + 1).clamp(1, 12) as u64;
            let d = tm.tm_mday.clamp(1, 31) as u64;
            return (
                y * 10_000 + m * 100 + d,
                tm.tm_hour.clamp(0, 23) as u32,
                tm.tm_min.clamp(0, 59) as u32,
            );
        }
    }
    (
        now_ms / DAY,
        ((now_ms / 3_600_000) % 24) as u32,
        ((now_ms / MINUTE_MS) % 60) as u32,
    )
}

#[cfg(not(unix))]
fn local_time_parts(now_ms: u64) -> (u64, u32, u32) {
    (
        now_ms / DAY,
        ((now_ms / 3_600_000) % 24) as u32,
        ((now_ms / MINUTE_MS) % 60) as u32,
    )
}

fn local_day_and_hour(now_ms: u64) -> (u64, u32) {
    let (day, hour, _) = local_time_parts(now_ms);
    (day, hour)
}

fn format_local_hhmm(ts_ms: u64) -> String {
    let (_, h, m) = local_time_parts(ts_ms);
    format!("{h:02}:{m:02}")
}

fn work_intensity(kind: &str, state: &str, mood: &str) -> u8 {
    if state == "failed" || matches!(mood, "frustrated" | "anxious" | "weary") {
        return 3;
    }
    match kind {
        "build" | "test" | "deploy" | "review" => 2,
        "write" | "search" => 2,
        _ => 1,
    }
}

fn work_kind_label(kind: &str) -> &'static str {
    match kind {
        "build" => "编码构建",
        "test" => "测试排错",
        "deploy" => "发布部署",
        "review" => "代码评审",
        "write" => "文档写作",
        "search" => "检索调研",
        "chat" => "对话交流",
        _ => "AI 协作",
    }
}

fn is_stress_signal(state: &str, mood: &str) -> bool {
    state == "failed" || matches!(mood, "frustrated" | "anxious")
}

impl WellnessTracker {
    pub fn load(path: Option<PathBuf>) -> Self {
        let inner = path
            .as_ref()
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|raw| serde_json::from_str::<TrackerInner>(&raw).ok())
            .unwrap_or_default();
        Self {
            inner: Mutex::new(inner),
            path,
        }
    }

    fn persist_snapshot(&self, snapshot: &TrackerInner) {
        let Some(ref path) = self.path else { return };
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(bytes) = serde_json::to_vec(snapshot) {
            let tmp = path.with_extension("json.tmp");
            if std::fs::write(&tmp, bytes).is_ok() {
                let _ = std::fs::rename(&tmp, path);
            }
        }
    }

    pub fn record_interaction(&self, now: u64, state: &str, mood: &str) {
        self.record_interaction_kind(now, "other", state, mood);
    }

    pub fn record_interaction_kind(&self, now: u64, kind: &str, state: &str, mood: &str) {
        let (day_key, _) = local_day_and_hour(now);
        self.record_interaction_with_day_kind(now, day_key, kind, state, mood);
    }

    #[cfg(test)]
    fn record_interaction_with_day(&self, now: u64, day_key: u64, state: &str, mood: &str) {
        self.record_interaction_with_day_kind(now, day_key, "other", state, mood);
    }

    fn record_interaction_with_day_kind(&self, now: u64, day_key: u64, kind: &str, state: &str, mood: &str) {
        let saved = {
            let mut inner = self.inner.lock().unwrap();
            if inner.day_key != day_key {
                inner.day_key = day_key;
                inner.today_accumulated_ms = 0;
                inner.session_start_at = None;
                inner.last_event_at = None;
            }
            if let Some(last) = inner.last_event_at {
                let gap = now.saturating_sub(last);
                if gap <= SESSION_BREAK_MS {
                    inner.today_accumulated_ms = inner.today_accumulated_ms.saturating_add(gap);
                } else {
                    inner.session_start_at = Some(now);
                }
            } else {
                inner.session_start_at = Some(now);
            }
            if inner.session_start_at.is_none() {
                inner.session_start_at = Some(now);
            }
            inner.last_event_at = Some(now);
            inner.away_since = None;
            inner.events.push(InteractionSample {
                at: now,
                kind: kind.to_string(),
                state: state.to_string(),
                mood: mood.to_string(),
                intensity: work_intensity(kind, state, mood),
            });
            let cutoff = now.saturating_sub(EVENT_RETENTION_MS);
            inner.events.retain(|e| e.at >= cutoff);
            if inner.events.len() > EVENT_CAP {
                let overflow = inner.events.len() - EVENT_CAP;
                inner.events.drain(0..overflow);
            }
            if self.path.is_some() { Some(inner.clone()) } else { None }
        };
        if let Some(snap) = saved {
            self.persist_snapshot(&snap);
        }
    }

    pub fn record_presence(&self, away: bool, now: u64) {
        let saved = {
            let mut inner = self.inner.lock().unwrap();
            if away {
                if inner.away_since.is_none() {
                    inner.away_since = Some(now);
                }
            } else if let Some(since) = inner.away_since.take() {
                // Away for 10+ minutes counts as a genuine away-from-screen break.
                if now.saturating_sub(since) >= 10 * MINUTE_MS {
                    inner.session_start_at = None;
                }
            }
            if self.path.is_some() { Some(inner.clone()) } else { None }
        };
        if let Some(snap) = saved {
            self.persist_snapshot(&snap);
        }
    }

    pub fn record_nudge(&self, now: u64, kind: &str) {
        let saved = {
            let mut inner = self.inner.lock().unwrap();
            inner.last_nudge_at = Some(now);
            let trimmed = kind.trim();
            if !trimmed.is_empty() {
                inner.last_nudge_kind = Some(trimmed.chars().take(32).collect());
            }
            if trimmed == "break" || trimmed == "rested" {
                inner.session_start_at = None;
                inner.last_event_at = None;
            }
            if self.path.is_some() { Some(inner.clone()) } else { None }
        };
        if let Some(snap) = saved {
            self.persist_snapshot(&snap);
        }
    }

    pub fn record_break_taken(&self, now: u64) {
        self.record_nudge(now, "break");
    }

    pub fn snapshot(&self, now: u64) -> WellnessSnapshot {
        let (day_key, local_hour) = local_day_and_hour(now);
        self.snapshot_at(now, day_key, local_hour)
    }

    fn snapshot_at(&self, now: u64, day_key: u64, local_hour: u32) -> WellnessSnapshot {
        let inner = self.inner.lock().unwrap();
        let same_day = inner.day_key == day_key;
        let session_active = same_day
            && inner
                .last_event_at
                .is_some_and(|last| now.saturating_sub(last) <= SESSION_BREAK_MS);

        let continuous_ms = if session_active {
            inner
                .session_start_at
                .map(|start| now.saturating_sub(start))
                .unwrap_or(0)
        } else {
            0
        };
        let tail_ms = if session_active {
            inner
                .last_event_at
                .map(|last| now.saturating_sub(last).min(5 * MINUTE_MS))
                .unwrap_or(0)
        } else {
            0
        };
        let today_ms = if same_day {
            inner.today_accumulated_ms.saturating_add(tail_ms)
        } else {
            0
        };

        let continuous_active_minutes = continuous_ms / MINUTE_MS;
        let today_active_minutes = today_ms / MINUTE_MS;

        let cut_15m = now.saturating_sub(15 * MINUTE_MS);
        let cut_20m = now.saturating_sub(20 * MINUTE_MS);
        let cut_60m = now.saturating_sub(60 * MINUTE_MS);

        let interactions_last_15m = inner.events.iter().filter(|e| e.at >= cut_15m).count();
        let interactions_last_60m = inner.events.iter().filter(|e| e.at >= cut_60m).count();
        let interactions_today = if same_day {
            inner
                .events
                .iter()
                .filter(|e| local_day_and_hour(e.at).0 == day_key)
                .count()
        } else {
            0
        };

        let recent_failures_last_20m = inner
            .events
            .iter()
            .filter(|e| e.at >= cut_20m && is_stress_signal(&e.state, &e.mood))
            .count();

        let mut frustrated_streak = 0usize;
        for sample in inner.events.iter().rev() {
            if now.saturating_sub(sample.at) > 25 * MINUTE_MS {
                break;
            }
            if is_stress_signal(&sample.state, &sample.mood) {
                frustrated_streak += 1;
            } else if sample.state == "completed" && sample.mood != "frustrated" {
                break;
            }
        }

        let cooldown_remaining_minutes = inner
            .last_nudge_at
            .map(|last| {
                let elapsed = now.saturating_sub(last);
                if elapsed >= NUDGE_COOLDOWN_MS {
                    0
                } else {
                    (NUDGE_COOLDOWN_MS - elapsed + MINUTE_MS - 1) / MINUTE_MS
                }
            })
            .unwrap_or(0);

        let mut recommendations = Vec::new();

        // 1. Emotional cool-down ("别生气 / 深呼吸稳一稳")
        if frustrated_streak >= 2
            || recent_failures_last_20m >= 3
            || (interactions_last_15m >= 12 && recent_failures_last_20m >= 1)
        {
            recommendations.push(WellnessRecommendation {
                kind: "calm_down",
                title: "深呼吸别生气",
                reason: format!(
                    "近 20 分钟出现 {recent_failures_last_20m} 次报错/挫败信号（连续 {frustrated_streak} 次），情绪容易紧绷"
                ),
                suggested_say: "别和它置气啦，先深呼吸两口、喝点温水，歇半分钟再看说不定一下就通了。",
                mood: "tender",
                action: "head-bump",
                urgency: "high",
            });
        }

        // 2. Late-night wind-down ("深夜早点歇")
        if (local_hour >= 23 || local_hour < 5) && continuous_active_minutes >= 25 {
            recommendations.push(WellnessRecommendation {
                kind: "wind_down",
                title: "夜深了准备收工",
                reason: format!("现在已经 {local_hour:02}:00，还连续在 AI 前忙了 {continuous_active_minutes} 分钟"),
                suggested_say: "夜深啦，手头关键改动先存一下，早点歇着别硬扛哦。",
                mood: "weary",
                action: "yawn",
                urgency: "high",
            });
        }

        // 3. Walk around ("离开屏幕走走")
        if continuous_active_minutes >= 90 || today_active_minutes >= 180 {
            recommendations.push(WellnessRecommendation {
                kind: "walk_around",
                title: "起来走走换换气",
                reason: format!(
                    "连续专注约 {continuous_active_minutes} 分钟（今日累计 {today_active_minutes} 分钟），久坐时间偏长"
                ),
                suggested_say: "连着忙好久啦，离屏幕起来走两圈、透透气再回来吧。",
                mood: "weary",
                action: "stretch-front",
                urgency: "high",
            });
        }

        // 4. Stand up & stretch ("站一下伸懒腰")
        if continuous_active_minutes >= 55 || interactions_last_15m >= 10 {
            recommendations.push(WellnessRecommendation {
                kind: "stand_stretch",
                title: "站起来松松肩颈",
                reason: format!(
                    "连续使用 {continuous_active_minutes} 分钟，近 15 分钟交互 {interactions_last_15m} 次，节奏较紧"
                ),
                suggested_say: "节奏好紧呀，方便的话站起来转转肩膀、伸个大懒腰吧。",
                mood: "playful",
                action: "stretch-front",
                urgency: "medium",
            });
        }

        // 5. Hydrate ("喝口水")
        if continuous_active_minutes >= 35 || interactions_last_60m >= 10 {
            recommendations.push(WellnessRecommendation {
                kind: "hydrate",
                title: "顺手喝口水",
                reason: format!(
                    "已连续交互 {continuous_active_minutes} 分钟（近 1 小时 {interactions_last_60m} 次），容易忘记补水"
                ),
                suggested_say: "顺手喝两口温水润润嗓子吧，水杯还在手边吗？",
                mood: "tender",
                action: "slow-blink",
                urgency: "medium",
            });
        }

        // 6. Eye rest ("抬头远眺护眼")
        if continuous_active_minutes >= 25 && interactions_last_15m >= 7 {
            recommendations.push(WellnessRecommendation {
                kind: "eye_rest",
                title: "远眺二十秒护眼",
                reason: format!("近 15 分钟高频交互 {interactions_last_15m} 次，盯屏密集"),
                suggested_say: "盯屏幕好专注呀，抬头看远处二十秒、多眨眨眼歇一会儿。",
                mood: "tender",
                action: "slow-blink",
                urgency: "low",
            });
        }

        // Avoid recommending the exact same kind twice in a row when an alternative exists.
        if let Some(last_kind) = inner.last_nudge_kind.as_deref() {
            if recommendations.len() > 1 && recommendations[0].kind == last_kind {
                let first = recommendations.remove(0);
                recommendations.push(first);
            }
        }

        // Analyze recent interaction content load (dominant work type + turn cadence + workload score).
        let recent_60m: Vec<&InteractionSample> = inner.events.iter().filter(|e| e.at >= cut_60m).collect();
        let avg_turn_interval_minutes = if recent_60m.len() >= 2 {
            let mut sum_ms = 0u64;
            let mut count = 0u64;
            for pair in recent_60m.windows(2) {
                let gap = pair[1].at.saturating_sub(pair[0].at);
                if gap <= SESSION_BREAK_MS {
                    sum_ms = sum_ms.saturating_add(gap);
                    count += 1;
                }
            }
            if count > 0 {
                Some((((sum_ms as f64 / count as f64) / MINUTE_MS as f64) * 10.0).round() / 10.0)
            } else {
                None
            }
        } else {
            None
        };

        let mut kind_counts: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
        let mut intensity_sum = 0usize;
        for sample in &recent_60m {
            intensity_sum += usize::from(sample.intensity.max(1));
            if !sample.kind.is_empty() && sample.kind != "other" {
                *kind_counts.entry(sample.kind.as_str()).or_insert(0) += 1;
            }
        }
        let dominant_work_kind = kind_counts
            .into_iter()
            .max_by_key(|(_, c)| *c)
            .map(|(k, _)| work_kind_label(k).to_string());
        let avg_intensity = if recent_60m.is_empty() {
            1.0
        } else {
            intensity_sum as f64 / recent_60m.len() as f64
        };
        let heavy_content = avg_intensity >= 1.85;
        let workload_score = ((continuous_active_minutes.min(120) as f64 * 0.42)
            + (interactions_last_15m.min(16) as f64 * 2.6 * (0.75 + 0.25 * avg_intensity))
            + (recent_failures_last_20m.min(5) as f64 * 7.5))
            .round()
            .clamp(0.0, 100.0) as u32;

        let cadence = if interactions_last_15m >= 12 || recent_failures_last_20m >= 3 || workload_score >= 78 {
            "overheated"
        } else if interactions_last_15m >= 6 || continuous_active_minutes >= 50 || workload_score >= 52 {
            "intense"
        } else if session_active {
            "steady"
        } else {
            "idle"
        };

        let risk_level = if recommendations.iter().any(|r| r.urgency == "high") {
            "high"
        } else if !recommendations.is_empty() {
            "attention"
        } else {
            "calm"
        };

        let primary_recommendation = recommendations.first().cloned();
        let should_nudge_now = primary_recommendation.is_some() && cooldown_remaining_minutes == 0;

        // Build a live, frequency-, duration- & content-intensity-adaptive rest plan (never static clock times).
        let high_freq = interactions_last_15m >= 7 || cadence == "intense" || cadence == "overheated";
        let load_trim: u64 = if heavy_content && high_freq { 5 } else { 0 };
        let hydrate_interval: u64 = if high_freq { 30u64.saturating_sub(load_trim) } else { 40 };
        let eye_interval: u64 = if high_freq { 20u64.saturating_sub(load_trim.min(4)) } else { 32 };
        let stretch_interval: u64 = if high_freq { 45u64.saturating_sub(load_trim) } else { 55 };
        let walk_interval: u64 = if heavy_content { 80 } else { 90 };

        let due_in = |interval: u64, active: u64, overdue_now: bool| -> u64 {
            if overdue_now {
                0
            } else if active == 0 {
                interval
            } else {
                let rem = interval.saturating_sub(active % interval);
                if rem == 0 { interval } else { rem }
            }
        };
        let fmt_timing = |mins: u64| -> String {
            if mins == 0 {
                "建议现在".to_string()
            } else if mins < 60 {
                format!("{mins} 分钟后")
            } else {
                let h = mins / 60;
                let m = mins % 60;
                if m == 0 { format!("{h} 小时后") } else { format!("{h} 小时 {m} 分后") }
            }
        };
        let fmt_clock = |mins: u64| -> String {
            format_local_hhmm(now.saturating_add(mins.saturating_mul(MINUTE_MS)))
        };

        let mut dynamic_plan: Vec<DynamicPlanItem> = Vec::new();
        if frustrated_streak >= 2 || recent_failures_last_20m >= 3 {
            dynamic_plan.push(DynamicPlanItem {
                kind: "calm_down",
                title: "深呼吸缓一缓",
                timing_label: "建议现在".to_string(),
                predicted_clock: fmt_clock(0),
                due_in_minutes: 0,
                reason: format!("近 20 分钟连续遇到 {recent_failures_last_20m} 次报错/卡顿，先松一口气"),
                suggested_say: "别和它置气啦，先深呼吸两口、喝点温水，歇半分钟再看说不定一下就通了。",
                priority: "high",
            });
        }
        if local_hour >= 23 || local_hour < 5 {
            let mins = 25u64.saturating_sub(continuous_active_minutes);
            dynamic_plan.push(DynamicPlanItem {
                kind: "wind_down",
                title: "夜深收工护精力",
                timing_label: fmt_timing(mins),
                predicted_clock: fmt_clock(mins),
                due_in_minutes: mins,
                reason: format!("当前 {local_hour:02}:00 仍在使用 AI，早点保存收工"),
                suggested_say: "夜深啦，手头关键改动先存一下，早点歇着别硬扛哦。",
                priority: "high",
            });
        }
        let eye_due = due_in(eye_interval, continuous_active_minutes, recommendations.iter().any(|r| r.kind == "eye_rest"));
        dynamic_plan.push(DynamicPlanItem {
            kind: "eye_rest",
            title: "远眺 20 秒护眼",
            timing_label: fmt_timing(eye_due),
            predicted_clock: fmt_clock(eye_due),
            due_in_minutes: eye_due,
            reason: if high_freq {
                format!("近 15 分钟高频交互 {interactions_last_15m} 次，护眼间隔自动缩短至 {eye_interval} 分钟")
            } else {
                format!("按当前专注节奏每 {eye_interval} 分钟远眺放松眼肌")
            },
            suggested_say: "盯屏幕好专注呀，抬头看远处二十秒、多眨眨眼歇一会儿。",
            priority: if eye_due == 0 { "medium" } else { "low" },
        });
        let hydrate_due = due_in(hydrate_interval, continuous_active_minutes, recommendations.iter().any(|r| r.kind == "hydrate"));
        dynamic_plan.push(DynamicPlanItem {
            kind: "hydrate",
            title: "顺手喝口温水",
            timing_label: fmt_timing(hydrate_due),
            predicted_clock: fmt_clock(hydrate_due),
            due_in_minutes: hydrate_due,
            reason: format!("连续专注 {continuous_active_minutes} 分钟 · 近 1 小时交互 {interactions_last_60m} 次"),
            suggested_say: "顺手喝两口温水润润嗓子吧，水杯还在手边吗？",
            priority: if hydrate_due == 0 { "medium" } else { "low" },
        });
        let stretch_due = due_in(stretch_interval, continuous_active_minutes, recommendations.iter().any(|r| r.kind == "stand_stretch"));
        dynamic_plan.push(DynamicPlanItem {
            kind: "stand_stretch",
            title: "起身活动肩颈",
            timing_label: fmt_timing(stretch_due),
            predicted_clock: fmt_clock(stretch_due),
            due_in_minutes: stretch_due,
            reason: if let Some(ref work) = dominant_work_kind {
                format!("近期以「{work}」为主，每 {stretch_interval} 分钟活动肩颈更省力")
            } else if high_freq {
                format!("节奏偏紧，每 {stretch_interval} 分钟站起来伸个懒腰")
            } else {
                format!("连续工作每 {stretch_interval} 分钟放松肩颈与腰背")
            },
            suggested_say: "节奏好紧呀，方便的话站起来转转肩膀、伸个大懒腰吧。",
            priority: if stretch_due == 0 { "high" } else { "medium" },
        });
        let walk_due = due_in(walk_interval, continuous_active_minutes, recommendations.iter().any(|r| r.kind == "walk_around"));
        dynamic_plan.push(DynamicPlanItem {
            kind: "walk_around",
            title: "离开屏幕走两圈",
            timing_label: fmt_timing(walk_due),
            predicted_clock: fmt_clock(walk_due),
            due_in_minutes: walk_due,
            reason: format!("今日累计使用 {today_active_minutes} 分钟，久坐满 {walk_interval} 分钟换换气"),
            suggested_say: "连着忙好久啦，离屏幕起来走两圈、透透气再回来吧。",
            priority: if walk_due == 0 { "high" } else { "low" },
        });

        dynamic_plan.sort_by_key(|item| {
            let prio = match item.priority { "high" => 0, "medium" => 1, _ => 2 };
            (item.due_in_minutes, prio)
        });
        dynamic_plan.truncate(4);

        let predicted_break_at = dynamic_plan
            .first()
            .map(|item| now.saturating_add(item.due_in_minutes.saturating_mul(MINUTE_MS)));

        let rhythm_summary = if let Some(ref rec) = primary_recommendation {
            format!(
                "连续专注 {} 分 · 负荷 {} · 近 15 分交互 {} 次，建议现在「{}」",
                continuous_active_minutes, workload_score, interactions_last_15m, rec.title
            )
        } else if let Some(next_item) = dynamic_plan.first() {
            if session_active {
                let kind_note = dominant_work_kind
                    .as_deref()
                    .map(|k| format!("（{k}）"))
                    .unwrap_or_default();
                format!(
                    "连续专注 {} 分{} · 预计 {}（{}）提醒「{}」",
                    continuous_active_minutes,
                    kind_note,
                    next_item.timing_label,
                    next_item.predicted_clock,
                    next_item.title
                )
            } else {
                format!(
                    "当前节奏轻松 · 今日累计 {} 分（{} 次交互），开始专注后将按内容负荷与频率动态排程",
                    today_active_minutes, interactions_today
                )
            }
        } else {
            "开始与 AI 协作后，会根据专注时长、内容负荷与交互频率动态总结休息节奏。".to_string()
        };

        WellnessSnapshot {
            continuous_active_minutes,
            today_active_minutes,
            interactions_last_15m,
            interactions_last_60m,
            interactions_today,
            recent_failures_last_20m,
            frustrated_streak,
            avg_turn_interval_minutes,
            dominant_work_kind,
            workload_score,
            predicted_break_at,
            local_hour,
            cadence,
            risk_level,
            cooldown_remaining_minutes,
            should_nudge_now,
            last_nudge_kind: inner.last_nudge_kind.clone(),
            last_nudge_at: inner.last_nudge_at,
            rhythm_summary,
            primary_recommendation,
            recommendations,
            dynamic_plan,
        }
    }
}

/// The six health actions a caller may request explicitly, in the same vocabulary the
/// inference engine uses. Kept public so the HTTP surface and MCP descriptions stay in sync.
pub const WELLNESS_KINDS: [&str; 6] = [
    "calm_down",
    "wind_down",
    "walk_around",
    "stand_stretch",
    "hydrate",
    "eye_rest",
];

/// Static template for one health action, used when an agent asks to deliver a specific
/// reminder ("提醒我现在喝口水") rather than relying on the inferred primary recommendation.
pub fn wellness_template(kind: &str) -> Option<WellnessRecommendation> {
    let rec = match kind {
        "calm_down" => WellnessRecommendation {
            kind: "calm_down",
            title: "深呼吸别生气",
            reason: "按你的需要，先缓一缓、深呼吸放松一下".into(),
            suggested_say: "别和它置气啦，先深呼吸两口、喝点温水，歇半分钟再看说不定一下就通了。",
            mood: "tender",
            action: "head-bump",
            urgency: "high",
        },
        "wind_down" => WellnessRecommendation {
            kind: "wind_down",
            title: "夜深了准备收工",
            reason: "按你的需要，提醒保存进度、准备早些休息".into(),
            suggested_say: "夜深啦，手头关键改动先存一下，早点歇着别硬扛哦。",
            mood: "weary",
            action: "yawn",
            urgency: "high",
        },
        "walk_around" => WellnessRecommendation {
            kind: "walk_around",
            title: "起来走走换换气",
            reason: "按你的需要，提醒离开屏幕活动一下".into(),
            suggested_say: "连着忙好久啦，离屏幕起来走两圈、透透气再回来吧。",
            mood: "weary",
            action: "stretch-front",
            urgency: "high",
        },
        "stand_stretch" => WellnessRecommendation {
            kind: "stand_stretch",
            title: "站起来松松肩颈",
            reason: "按你的需要，提醒起身伸展肩颈".into(),
            suggested_say: "节奏好紧呀，方便的话站起来转转肩膀、伸个大懒腰吧。",
            mood: "playful",
            action: "stretch-front",
            urgency: "medium",
        },
        "hydrate" => WellnessRecommendation {
            kind: "hydrate",
            title: "顺手喝口水",
            reason: "按你的需要，提醒喝两口温水补补水".into(),
            suggested_say: "顺手喝两口温水润润嗓子吧，水杯还在手边吗？",
            mood: "tender",
            action: "slow-blink",
            urgency: "medium",
        },
        "eye_rest" => WellnessRecommendation {
            kind: "eye_rest",
            title: "远眺二十秒护眼",
            reason: "按你的需要，提醒抬头远眺放松眼睛".into(),
            suggested_say: "盯屏幕好专注呀，抬头看远处二十秒、多眨眨眼歇一会儿。",
            mood: "tender",
            action: "slow-blink",
            urgency: "low",
        },
        _ => return None,
    };
    Some(rec)
}

#[tauri::command]
pub fn get_wellness_summary(state: State<'_, WellnessTracker>) -> WellnessSnapshot {
    state.snapshot(super::now_millis())
}

#[tauri::command]
pub fn ack_wellness_break(state: State<'_, WellnessTracker>) -> WellnessSnapshot {
    let now = super::now_millis();
    state.record_break_taken(now);
    state.snapshot(now)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plan_is_idempotent_and_personal_items_survive() {
        let mut items = Vec::new();
        let times = vec![1, 2, 3, 4, 5];
        apply(&mut items, Some(times.clone()), 0, false).unwrap();
        let mut personal = items[0].clone();
        personal.id = "user".into();
        items.push(personal);
        apply(&mut items, Some(times), 0, true).unwrap();
        assert!(items[1].text.starts_with("Take a sip"));
        assert_eq!(items.len(), 6);
        assert!(items.iter().all(|r| r.repeat_every_minutes == 1440));
        assert!(apply(&mut items, Some(vec![]), 0, false).is_err());
        assert_eq!(items.len(), 6);
        skip_missed(&mut items, 3_600_000);
        assert_eq!(items[0].due, 1);
        assert_eq!(items[1].due, DAY + 1);
        apply(&mut items, None, 0, false).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].id, "user");
    }

    #[test]
    fn wellness_infers_hydrate_stand_walk_and_calm_down_from_duration_and_frequency() {
        let tracker = WellnessTracker::default();
        let day = 20261230;
        let t0 = 1_700_000_000_000u64;

        // 40 minutes of steady AI usage -> recommends hydrate
        tracker.record_interaction_with_day(t0, day, "running", "focused");
        tracker.record_interaction_with_day(t0 + 15 * MINUTE_MS, day, "completed", "focused");
        tracker.record_interaction_with_day(t0 + 30 * MINUTE_MS, day, "running", "focused");
        tracker.record_interaction_with_day(t0 + 40 * MINUTE_MS, day, "completed", "focused");
        let snap = tracker.snapshot_at(t0 + 40 * MINUTE_MS, day, 14);
        assert_eq!(snap.continuous_active_minutes, 40);
        assert!(snap.recommendations.iter().any(|r| r.kind == "hydrate"));
        assert!(snap.should_nudge_now);

        // High-frequency sprint + consecutive failures -> prioritizes calm_down ("别生气")
        for i in 0..3 {
            tracker.record_interaction_with_day(t0 + (41 + i) * MINUTE_MS, day, "failed", "frustrated");
        }
        let stressed = tracker.snapshot_at(t0 + 45 * MINUTE_MS, day, 14);
        assert_eq!(stressed.primary_recommendation.as_ref().map(|r| r.kind), Some("calm_down"));
        assert_eq!(stressed.risk_level, "high");

        // Acknowledging nudge activates 25-minute cooldown and rotates recommendation priority
        tracker.record_nudge(t0 + 45 * MINUTE_MS, "calm_down");
        let cooled = tracker.snapshot_at(t0 + 50 * MINUTE_MS, day, 14);
        assert!(!cooled.should_nudge_now);
        assert_eq!(cooled.cooldown_remaining_minutes, 20);

        // 95 minutes continuous -> recommends walk_around and stand_stretch
        tracker.record_interaction_with_day(t0 + 60 * MINUTE_MS, day, "completed", "focused");
        tracker.record_interaction_with_day(t0 + 75 * MINUTE_MS, day, "completed", "focused");
        tracker.record_interaction_with_day(t0 + 95 * MINUTE_MS, day, "completed", "focused");
        let long_snap = tracker.snapshot_at(t0 + 95 * MINUTE_MS, day, 15);
        assert!(long_snap.recommendations.iter().any(|r| r.kind == "walk_around"));
        assert!(long_snap.recommendations.iter().any(|r| r.kind == "stand_stretch"));
        assert!(long_snap.should_nudge_now);

        // 25-minute idle gap resets continuous session
        let after_break = tracker.snapshot_at(t0 + 125 * MINUTE_MS, day, 16);
        assert_eq!(after_break.continuous_active_minutes, 0);
        assert_eq!(after_break.cadence, "idle");
    }

    #[test]
    fn wellness_detects_late_night_and_away_break() {
        let tracker = WellnessTracker::default();
        let day = 20261230;
        let t0 = 1_700_000_000_000u64;

        tracker.record_interaction_with_day(t0, day, "running", "focused");
        tracker.record_interaction_with_day(t0 + 15 * MINUTE_MS, day, "completed", "focused");
        tracker.record_interaction_with_day(t0 + 28 * MINUTE_MS, day, "running", "weary");
        let late = tracker.snapshot_at(t0 + 28 * MINUTE_MS, day, 23);
        assert_eq!(late.primary_recommendation.as_ref().map(|r| r.kind), Some("wind_down"));

        // Stepping away for 12 minutes resets session start upon return
        tracker.record_presence(true, t0 + 29 * MINUTE_MS);
        tracker.record_presence(false, t0 + 42 * MINUTE_MS);
        let returned = tracker.snapshot_at(t0 + 42 * MINUTE_MS, day, 23);
        assert_eq!(returned.continuous_active_minutes, 0);
    }
}
