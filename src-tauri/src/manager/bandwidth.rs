use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc,
};

use crate::registry::Registry;

static USER_GLOBAL_LIMIT_BPS: AtomicU64 = AtomicU64::new(0);

pub fn set_user_global_limit_bps(bps: u64) {
    USER_GLOBAL_LIMIT_BPS.store(bps, Ordering::Relaxed);
}

pub fn get_user_global_limit_bps() -> u64 {
    USER_GLOBAL_LIMIT_BPS.load(Ordering::Relaxed)
}

impl super::DownloadsManager {
    pub(super) async fn monitor_download_speed() {
        let reports = Arc::clone(&Registry::get_state().reports);
        let bandwidth_limit = Arc::clone(&Registry::get_state().bandwidth_limit);

        let active_count = reports.len();
        let total_bps = reports
            .iter()
            .map(|r| r.speed_bps.load(Ordering::Relaxed))
            .sum::<u64>();

        if let Some(tray) = Registry::get_state().app_handle.tray_by_id("danDown-tray") {
            let tooltip = if active_count > 0 {
                let mbps = total_bps as f64 / (1024.0 * 1024.0);
                if mbps >= 0.1 {
                    format!("danDown · {active_count} active · {mbps:.1} MB/s")
                } else {
                    format!("danDown · {active_count} active · {} KB/s", total_bps / 1024)
                }
            } else {
                "danDown Download Manager".to_string()
            };
            let _ = tray.set_tooltip(Some(tooltip));
        }

        let download_len = active_count.max(1) as u64;

        if download_len == 1 {
            if bandwidth_limit.load(Ordering::Relaxed) > 0.0 {
                bandwidth_limit.store(0.0, Ordering::Relaxed);
            }
            return;
        }

        let all_stable_speed = reports
            .iter()
            .all(|r| r.stable_speed.load(Ordering::Relaxed));

        if !all_stable_speed {
            if bandwidth_limit.load(Ordering::Relaxed) > 0.0 {
                bandwidth_limit.store(0.0, Ordering::Relaxed);
            }
            return;
        }

        let download_speed = Arc::clone(&Registry::get_state().download_speed);

        let current_speed = reports
            .iter()
            .map(|r| r.speed_bps.load(Ordering::Relaxed))
            .sum::<u64>() as f64;

        let mut last_speed = download_speed.load(Ordering::Relaxed);

        if current_speed > last_speed {
            last_speed = current_speed as f64;
        } else if current_speed < last_speed {
            last_speed = current_speed * 1.1;
        }

        download_speed.store(last_speed, Ordering::Relaxed);
        bandwidth_limit.store(current_speed / download_len as f64, Ordering::Relaxed);
    }
}
