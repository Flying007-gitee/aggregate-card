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
const DEFAULT_CITY = '北京';  // 定位查不到城市名时的兜底

// 和风天气 API 配置
const QWEATHER_HOST = 'jy4d956g2w.re.qweatherapi.com';
const QWEATHER_KEY = 'ba18fba7cfe14540825bb8f02e5c0ef6';

const PREFERENCES_NAME = 'aggregate_card_prefs';
const KEY_STEP_BASELINE = 'stepBaseline';
const KEY_STEP_DATE = 'stepBaselineDate';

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

  // 获取当日步数（时间曲线法：记录每次 readings 的时间+累计值，鲁棒检测异常）
  private async getDailyStepCount(): Promise<number> {
    try {
      const prefs = await dataPreferences.getPreferences(this.context, PREFERENCES_NAME);
      const now = Date.now();
      const todayStart = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00+08:00').getTime();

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

      // 传感器未就绪 → 返回上次缓存值
      if (currentSteps === 0) {
        const lastLog = String(await prefs.get('stepLog', '[]'));
        if (lastLog !== '[]') {
          const log: Array<{t: number, s: number}> = JSON.parse(lastLog);
          if (log.length > 0) {
            // 返回上次记录的步数值（不至于丢失数据）
            return Math.max(0, Number(await prefs.get('lastDailySteps', 0)));
          }
        }
        return 0;
      }

      // 读取时间曲线 log: [{t: timestamp, s: cumulativeSteps}, ...]
      const logStr = String(await prefs.get('stepLog', '[]'));
      let log: Array<{t: number, s: number}> = JSON.parse(logStr);

      // 检测设备重启：当前累计值 < 上次记录的累计值
      const lastEntry = log.length > 0 ? log[log.length - 1] : null;
      const rebooted = lastEntry !== null && currentSteps < lastEntry.s;

      if (rebooted) {
        // 清空旧日志，重新开始记录
        hilog.warn(0x0000, 'AggregateCard', 'Device reboot detected (current=%{public}d < last=%{public}d), resetting step log',
          currentSteps, lastEntry.s);
        log = [];
      }

      // 追加本次读数
      log.push({ t: now, s: currentSteps });

      // 保留最近200条（约100小时数据，30分钟一次）
      if (log.length > 200) log = log.slice(-200);
      await prefs.put('stepLog', JSON.stringify(log));

      // 找今日基线：今日最早的一条记录
      let baseline = 0;
      for (const entry of log) {
        if (entry.t >= todayStart && entry.s > 0) {
          baseline = entry.s;
          break;
        }
      }

      // 今日无记录（刚部署或刚重启后的第一个读数）
      if (baseline === 0 && log.length > 0) {
        // 用最早的一条记录作基线（第一次读数）
        baseline = log[0].s;
      }

      // 兜底：本次读数就是基线（首次记录）
      if (baseline === 0 || baseline > currentSteps) {
        baseline = currentSteps;
      }

      // 保存基线到旧字段（兼容 Index.ets 无需修改）
      await prefs.put(KEY_STEP_BASELINE, baseline);
      await prefs.put(KEY_STEP_DATE, new Date().toISOString().slice(0, 10));

      const dailySteps = Math.max(0, currentSteps - baseline);
      await prefs.put('lastDailySteps', dailySteps);
      await prefs.flush();

      return dailySteps;
    } catch (err) {
      hilog.warn(0x0000, 'AggregateCard', 'Step count calc failed: %{public}s', JSON.stringify(err));
      return 0;
    }
  }

  // 获取日程（从 Preferences 本地存储读取）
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
              const titles = String(event.title).split(/[,，]/).map((s: string) => s.trim()).filter((s: string) => s.length > 0);
              for (const t of titles) {
                if (!result.today.includes(t)) result.today.push(t);
              }
            }
            if (event.startTime <= dayAfterStart && event.endTime >= tomorrowStart) {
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
        const cachedCity = await prefs.get('cacheCity', '');
        if (!cachedCity) {
          try {
            const addrs = await geoLocationManager.getAddressesFromLocation({ latitude: Number(lat), longitude: Number(lon) });
            if (addrs && addrs.length > 0) {
              await prefs.put('cacheCity', addrs[0].subAdministrativeArea || addrs[0].locality || '');
              await prefs.flush();
            }
          } catch (_) { }
        }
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
          const locality = addresses[0].locality || '';
          const district = addresses[0].subAdministrativeArea || '';
          await prefs.put('cacheCity', district || locality || '');
        }
      } catch (_) { }
      await prefs.flush();
      return { lat: lat2, lon: lon2 };
    } catch (err) {
      hilog.warn(0x0000, 'AggregateCard', 'Get location failed, using default: %{public}s', JSON.stringify(err));
      try {
        const prefs = await dataPreferences.getPreferences(this.context, PREFERENCES_NAME);
        const addrs = await geoLocationManager.getAddressesFromLocation({ latitude: LATITUDE, longitude: LONGITUDE });
        if (addrs && addrs.length > 0) {
          await prefs.put('cacheCity', addrs[0].subAdministrativeArea || addrs[0].locality || '');
          await prefs.flush();
        }
      } catch (_) { }
      return { lat: LATITUDE, lon: LONGITUDE };
    }
  }

  // 获取天气+城市（和风天气专属 host）
  // ① /geo/v2/city/lookup → name 字段是区名 ② /v7/weather/now → 温度+文本
  private async getWeather(lat: number, lon: number): Promise<{weather: string, city: string}> {
    const locationStr = `${lon.toFixed(2)},${lat.toFixed(2)}`;

    try {
      const httpRequest = http.createHttp();

      // 第一步：城市查询 → 拿区名（name 字段）
      const cityUrl =
        `https://${QWEATHER_HOST}/geo/v2/city/lookup?` +
        `location=${locationStr}&key=${QWEATHER_KEY}`;
      const cityResp = await httpRequest.request(cityUrl, { method: http.RequestMethod.GET });

      let district = '';
      if (cityResp.responseCode === 200) {
        const cityData = JSON.parse(cityResp.result as string);
        if (cityData.code === '200' && cityData.location && cityData.location.length > 0) {
          // name="东城" adm1="北京市" → 优先用 name（区名）
          district = cityData.location[0].name || '';
        }
      }

      // 第二步：实时天气 → 拿温度+文本
      const weatherUrl =
        `https://${QWEATHER_HOST}/v7/weather/now?` +
        `location=${locationStr}&key=${QWEATHER_KEY}`;
      const weatherResp = await httpRequest.request(weatherUrl, { method: http.RequestMethod.GET });
      httpRequest.destroy();

      if (weatherResp.responseCode === 200) {
        const weatherData = JSON.parse(weatherResp.result as string);
        if (weatherData.code === '200') {
          const temp = weatherData.now.temp;
          const text = weatherData.now.text;
          const icon = this.qweatherIcon(text);
          return {
            weather: `${temp}°C ${icon} ${text}`,
            city: district
          };
        }
      }
      return { weather: '--°C', city: district };
    } catch (err) {
      hilog.warn(0x0000, 'AggregateCard', 'Get weather failed: %{public}s', JSON.stringify(err));
      return { weather: '--°C', city: '' };
    }
  }

  // 和风天气文字 → emoji
  private qweatherIcon(text: string): string {
    const map: Record<string, string> = {
      '晴': '☀️', '少云': '🌤️', '晴间多云': '🌤️',
      '多云': '⛅', '阴': '☁️',
      '小雨': '🌧️', '中雨': '🌧️', '大雨': '🌧️', '暴雨': '🌧️',
      '雷阵雨': '⛈️', '雷阵雨伴有冰雹': '⛈️',
      '小雪': '🌨️', '中雪': '🌨️', '大雪': '🌨️',
      '雾': '🌫️', '霾': '🌫️', '扬沙': '🌫️', '沙尘暴': '🌫️',
      '阵雨': '🌦️', '毛毛雨': '🌦️'
    };
    return map[text] || '🌤️';
  }

  // 组装所有卡片数据
  private async buildCardData(): Promise<Record<string, string>> {
    const loc = await this.getCachedLocation();
    const [events, steps, weatherResult] = await Promise.all([
      this.getAppCalendarEvents(),
      this.getDailyStepCount(),
      this.getWeather(loc.lat, loc.lon),
    ]);

    const todayText = events.today.length > 0
      ? events.today.map(e => `· ${e}`).join('  ')
      : '暂无日程';

    const tomorrowText = events.tomorrow.length > 0
      ? events.tomorrow.map(e => `· ${e}`).join('  ')
      : '';

    const stepFormatted = steps.toLocaleString('zh-CN');

    // 保存区名到 Preferences（供 Index.ets refreshCard 使用）
    const prefs2 = await dataPreferences.getPreferences(this.context, PREFERENCES_NAME);
    if (weatherResult.city) {
      await prefs2.put('cacheCity', weatherResult.city);
    }
    const cityName = weatherResult.city || DEFAULT_CITY;
    const displayCity = cityName ? '  ' + cityName : '';

    const cardData = {
      'date': this.getFormattedDate(),
      'weather': weatherResult.weather + displayCity,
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