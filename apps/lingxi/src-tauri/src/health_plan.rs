use super::{MemoryState, Reminder, REMINDER_CAP};
use tauri::State;

const PLAN: &str = include_str!("../../../../integrations/skills/lingxi-health/assets/plan.json");
const PREFIX: &str = "health:";
const DAY: u64 = 86_400_000;

#[derive(serde::Deserialize)]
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
}
