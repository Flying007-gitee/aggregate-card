/*
 * Copyright (c) 2026 AggregateCard Contributors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// 聚合卡片 - FormExtensionAbility
// 负责卡片生命周期管理、数据获取与定时刷新
import FormExtensionAbility from '@ohos.app.form.FormExtensionAbility';
import formBindingData from '@ohos.app.form.formBindingData';
import formInfo from '@ohos.app.form.formInfo';
import formProvider from '@ohos.app.form.formProvider';
import Want from '@ohos.app.ability.Want';
import hilog from '@ohos.hilog';
import http from '@ohos.net.http';
import sensor from '@ohos.sensor';
import calendarManager from '@ohos.calendarManager';
import geoLocationManager from '@ohos.geoLocationManager';
import dataPreferences from '@ohos.data.preferences';
import { BusinessError } from '@ohos.base';

// ===== 配置区：改为你所在城市 =====
const LATITUDE = 39.9042;    // 纬度（北京）
const LONGITUDE = 116.4074;  // 经度（北京）

const PREFERENCES_NAME = 'aggregate_card_prefs';
const KEY_STEP_BASELINE = 'stepBaseline';
const KEY_STEP_DATE = 'stepBaselineDate';
const INITIAL_STEP_BASELINE = 15000; // 卡片首次部署时的累计步数

export default class EntryFormAbility extends FormExtensionAbility {
  // 格式化当前日期（不含具体时间）
  private getFormattedDate(): string {
    const now = new Date();
    const weekDays = ['日', '一', '二', '三', '四', '五', '六'];
    const month = (now.getMonth() + 1).toString().padStart(2, '0');
    const day = now.getDate().toString().padStart(2, '0');
    const wd = weekDays[now.getDay()];
    return `${month}月${day}日 周${wd}`;
  }

  // 格式化某天日期
  private formatEventDate(date: Date): string {
    const weekDays = ['日', '一', '二', '三', '四', '五', '六'];
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const day = date.getDate().toString().padStart(2, '0');
    const wd = weekDays[date.getDay()];
    return `${month}月${day}日 周${wd}`;
  }

  // 获取当日步数（用 preferences 差值法）
  private async getDailyStepCount(): Promise<number> {
    try {
      const prefs = await dataPreferences.getPreferences(this.context, PREFERENCES_NAME);
      const baseline = Number(await prefs.get(KEY_STEP_BASELINE, 0)) as number;
      const baselineDate = String(await prefs.get(KEY_STEP_DATE, ''));
      const todayStr = new Date().toISOString().slice(0, 10); // YYYY-MM-DD

      // 获取当前累计步数
      const currentSteps = await new Promise<number>((resolve) => {
        try {
          sensor.once(sensor.SensorId.PEDOMETER, (data: sensor.PedometerResponse) => {
            resolve(data.steps || 0);
          });
        } catch (err) {
          hilog.warn(0x0000, 'AggregateCard', 'Get pedometer failed: %{public}s', JSON.stringify(err));
          resolve(0);
        }
        setTimeout(() => resolve(0), 3000);
      });

      // 第一次运行：用 16050 作为固定基线，并且直接算出今日步数
      if (baseline === 0) {
        await prefs.put(KEY_STEP_BASELINE, INITIAL_STEP_BASELINE);
        await prefs.put(KEY_STEP_DATE, todayStr);
        await prefs.flush();
        return Math.max(0, currentSteps - INITIAL_STEP_BASELINE);
      }

      // 跨天了：用当前累计值作为今日基线（0点后步数累计值）
      if (baselineDate !== todayStr) {
        await prefs.put(KEY_STEP_BASELINE, currentSteps);
        await prefs.put(KEY_STEP_DATE, todayStr);
        await prefs.flush();
        return 0; // 新的一天从0重新累计
      }

      // 当日步数 = 当前累计 - 基线
      const dailySteps = Math.max(0, currentSteps - baseline);
      return dailySteps;
    } catch (err) {
      hilog.warn(0x0000, 'AggregateCard', 'Step count calc failed: %{public}s', JSON.stringify(err));
      return 0;
    }
  }

  // 获取日程（从 Preferences 本地存储读取，避免 Calendar Kit 跨 context 读取问题）
  private async getAppCalendarEvents(): Promise<{ today: string[], tomorrow: string[] }> {
    const result = { today: [] as string[], tomorrow: [] as string[] };
    try {
      const prefs = await dataPreferences.getPreferences(this.context, PREFERENCES_NAME);
      const raw = await prefs.get('savedEvents', '');

      if (raw && String(raw).length > 0) {
        const stored = JSON.parse(String(raw));
        if (Array.isArray(stored)) {
          const now = new Date();
          const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
          const tomorrowStart = todayStart + 86400000;
          const dayAfterStart = todayStart + 2 * 86400000;

          for (const event of stored) {
            if (event.startTime <= tomorrowStart && event.endTime >= todayStart) {
              // 今日日程：事件在今天范围内
              const titles = String(event.title).split(/[,，]/).map((s: string) => s.trim()).filter((s: string) => s.length > 0);
              for (const t of titles) {
                if (!result.today.includes(t)) result.today.push(t);
              }
            }
            if (event.startTime <= dayAfterStart && event.endTime >= tomorrowStart) {
              // 明日日程
              const titles = String(event.title).split(/[,，]/).map((s: string) => s.trim()).filter((s: string) => s.length > 0);
              for (const t of titles) {
                if (!result.tomorrow.includes(t)) result.tomorrow.push(t);
              }
            }
          }
        }
      }
    } catch (err) {
      hilog.warn(0x0000, 'AggregateCard', 'Read saved events failed: %{public}s', JSON.stringify(err));
    }
    return result;
  }

  // 获取缓存的定位（每小时刷新一次）
  private async getCachedLocation(): Promise<{ lat: number, lon: number }> {
    try {
      const prefs = await dataPreferences.getPreferences(this.context, PREFERENCES_NAME);
      const lat = await prefs.get('cacheLat', 0);
      const lon = await prefs.get('cacheLon', 0);
      const ts = await prefs.get('cacheLocTs', 0);
      const now = Date.now();
      // 缓存1小时内有效
      if (Number(lat) !== 0 && Number(ts) > 0 && (now - Number(ts)) < 3600000) {
        return { lat: Number(lat), lon: Number(lon) };
      }
      // 请求定位
      const loc = await geoLocationManager.getCurrentLocation();
      const lat2 = loc.latitude;
      const lon2 = loc.longitude;
      await prefs.put('cacheLat', lat2);
      await prefs.put('cacheLon', lon2);
      await prefs.put('cacheLocTs', now);
      // 获取城市名
      try {
        const addresses = await geoLocationManager.getAddressesFromLocation({ latitude: lat2, longitude: lon2 });
        if (addresses && addresses.length > 0) {
          const city = addresses[0].locality || '';
          const district = addresses[0].subAdministrativeArea || '';
          await prefs.put('cacheCity', district || '');
        }
      } catch (_) { }
      await prefs.flush();
      return { lat: lat2, lon: lon2 };
    } catch (err) {
      hilog.warn(0x0000, 'AggregateCard', 'Get location failed, using default: %{public}s', JSON.stringify(err));
      return { lat: LATITUDE, lon: LONGITUDE };
    }
  }

  // 获取天气（Open-Meteo，基于给定坐标）
  private async getWeather(lat: number, lon: number): Promise<string> {
    try {
      const httpRequest = http.createHttp();
      const url =
        `https://api.open-meteo.com/v1/forecast?` +
        `latitude=${lat}&longitude=${lon}` +
        `&current=temperature_2m,weather_code,relative_humidity_2m` +
        `&timezone=auto`;
      const resp = await httpRequest.request(url, { method: http.RequestMethod.GET });
      httpRequest.destroy();

      if (resp.responseCode === 200) {
        const data = JSON.parse(resp.result as string);
        const current = data.current;
        const temp = current.temperature_2m;
        const wmoCode = current.weather_code;
        const weatherText = this.wmoCodeToText(wmoCode);
        return `${temp}°C ${weatherText}`;
      }
      return '--°C';
    } catch (err) {
      hilog.warn(0x0000, 'AggregateCard', 'Get weather failed: %{public}s', JSON.stringify(err));
      return '--°C';
    }
  }

  // WMO 天气代码转中文描述
  private wmoCodeToText(code: number): string {
    const map: Record<number, string> = {
      0: '☀️ 晴', 1: '🌤️ 晴间多云', 2: '⛅ 多云', 3: '☁️ 阴',
      45: '🌫️ 雾', 48: '🌫️ 雾凇',
      51: '🌦️ 小毛毛雨', 53: '🌦️ 毛毛雨', 55: '🌦️ 大毛毛雨',
      56: '🌦️ 冻毛毛雨', 57: '🌦️ 冻毛毛雨',
      61: '🌧️ 小雨', 63: '🌧️ 中雨', 65: '🌧️ 大雨',
      66: '🌧️ 冻雨', 67: '🌧️ 冻雨',
      71: '🌨️ 小雪', 73: '🌨️ 中雪', 75: '🌨️ 大雪',
      77: '🌨️ 雪粒',
      80: '🌦️ 阵雨', 81: '🌦️ 中阵雨', 82: '🌦️ 大阵雨',
      85: '🌨️ 小阵雪', 86: '🌨️ 大阵雪',
      95: '⛈️ 雷暴', 96: '⛈️ 雷暴+冰雹', 99: '⛈️ 雷暴+冰雹'
    };
    return map[code] || '🌤️';
  }

  // 组装所有卡片数据
  private async buildCardData(): Promise<Record<string, string>> {
    const loc = await this.getCachedLocation();
    const [events, steps, weather] = await Promise.all([
      this.getAppCalendarEvents(),
      this.getDailyStepCount(),
      this.getWeather(loc.lat, loc.lon),
    ]);

    // 今日日程格式化（紧凑横排，用 · 分隔）
    const todayText = events.today.length > 0
      ? events.today.map(e => `· ${e}`).join('  ')
      : '暂无日程';

    // 明日日程格式化（紧凑横排）
    const tomorrowText = events.tomorrow.length > 0
      ? events.tomorrow.map(e => `· ${e}`).join('  ')
      : '';

    const stepFormatted = steps.toLocaleString('zh-CN');

    // 保存当前天气、步数、城市到 Preferences
    const prefs2 = await dataPreferences.getPreferences(this.context, PREFERENCES_NAME);
    const city = await prefs2.get('cacheCity', '');
    const cardData = {
      'date': this.getFormattedDate(),
      'weather': weather + (city ? '  ' + String(city) : ''),
      'stepText': `${stepFormatted} 步`,
      'calendar': todayText,
      'calendarTomorrow': tomorrowText,
    };

    dataPreferences.getPreferences(this.context, PREFERENCES_NAME).then((prefs) => {
      prefs.put('lastWeather', cardData['weather']).then(() => prefs.flush()).catch(() => {});
      prefs.put('lastStepText', cardData['stepText']).then(() => prefs.flush()).catch(() => {});
    }).catch(() => {});

    return cardData;
  }

  // ========== 卡片生命周期 ==========

  onAddForm(want: Want): formBindingData.FormBindingData {
    hilog.info(0x0000, 'AggregateCard', 'onAddForm');
    const data: Record<string, string> = {
      'date': this.getFormattedDate(),
      'weather': '加载中...',
      'stepText': '0 步',
      'calendar': '暂无日程',
      'calendarTomorrow': '',
    };

    this.buildCardData().then((cardData) => {
      const params = want.parameters as Record<string, Object>;
      const formId = params['ohos.extra.param.key.formIdentity'] as string;
      if (formId) {
        // 保存 formId 到 ApplicationContext（供 Index.ets 刷新卡片用）
        dataPreferences.getPreferences(this.context.getApplicationContext(), PREFERENCES_NAME).then((prefs) => {
          prefs.put('activeFormId', formId).then(() => prefs.flush()).catch(() => {});
        }).catch(() => {});
        formProvider.updateForm(formId, formBindingData.createFormBindingData(cardData))
          .catch((err: BusinessError) => {
            hilog.error(0x0000, 'AggregateCard', 'Update form on add failed: %{public}s', JSON.stringify(err));
          });
      }
    });
    return formBindingData.createFormBindingData(data);
  }

  onUpdateForm(formId: string): void {
    hilog.info(0x0000, 'AggregateCard', 'onUpdateForm: %{public}s', formId);
    this.buildCardData().then((cardData) => {
      formProvider.updateForm(formId, formBindingData.createFormBindingData(cardData))
        .catch((err: BusinessError) => {
          hilog.error(0x0000, 'AggregateCard', 'Update form failed: %{public}s', JSON.stringify(err));
        });
    }).catch(() => {
      // 数据获取失败时至少更新日期
      formProvider.updateForm(formId, formBindingData.createFormBindingData({ 'date': this.getFormattedDate() }))
        .catch(() => {});
    });
  }

  onFormEvent(formId: string, message: string): void {
    hilog.info(0x0000, 'AggregateCard', 'onFormEvent: formId=%{public}s, messageRaw=%{public}s', formId, JSON.stringify(message));

    let msg = '';
    if (typeof message === 'string') {
      try {
        const parsed = JSON.parse(message);
        msg = typeof parsed.message === 'string' ? parsed.message : '';
      } catch {
        msg = message;
      }
    } else if (typeof message === 'object' && message !== null) {
      msg = (message as Record<string, Object>)['message'] as string || '';
    }

    if (msg === 'refresh' || msg === '') {
      this.buildCardData().then((cardData) => {
        formProvider.updateForm(formId, formBindingData.createFormBindingData(cardData))
          .catch((err: BusinessError) => {
            hilog.error(0x0000, 'AggregateCard', 'Refresh form failed: %{public}s', JSON.stringify(err));
          });
      }).catch(() => {
        formProvider.updateForm(formId, formBindingData.createFormBindingData({ 'date': this.getFormattedDate() }))
          .catch(() => {});
      });
    }
  }

  onRemoveForm(formId: string): void {
    hilog.info(0x0000, 'AggregateCard', 'onRemoveForm: %{public}s', formId);
  }

  onCastToNormalForm(formId: string): void {
    hilog.info(0x0000, 'AggregateCard', 'onCastToNormalForm: %{public}s', formId);
  }

  onAcquireFormState(want: Want): formInfo.FormState {
    return formInfo.FormState.READY;
  }
}