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

// 聚合卡片 - 主页（新建日程 + 日程列表）
import router from '@ohos.router';
import calendarManager from '@ohos.calendarManager';
import dataPreferences from '@ohos.data.preferences';
import formBindingData from '@ohos.app.form.formBindingData';
import formProvider from '@ohos.app.form.formProvider';
import abilityAccessCtrl, { Permissions } from '@ohos.abilityAccessCtrl';
import hilog from '@ohos.hilog';
import sensor from '@ohos.sensor';
import { BusinessError } from '@ohos.base';

// 本地存储的日程数据结构
interface SavedEvent {
  title: string;
  startTime: number;
  endTime: number;
  isAllDay: boolean;
}

@Entry
@Component
struct Index {
  @State isAllDay: boolean = true;
  @State title: string = '';
  @State startDateYear: number = new Date().getFullYear();
  @State startDateMonth: number = new Date().getMonth();
  @State startDateDay: number = new Date().getDate();
  @State endDateYear: number = new Date().getFullYear();
  @State endDateMonth: number = new Date().getMonth();
  @State endDateDay: number = new Date().getDate() + 7;
  @State startHour: number = 9;
  @State startMinute: number = 0;
  @State endHour: number = 10;
  @State endMinute: number = 0;
  @State saveStatus: string = '';
  @State events: SavedEvent[] = [];
  @State initialSteps: string = ''; // 用户手动输入的当日步数初始值
  private calMgr: calendarManager.CalendarManager | null = null;

  aboutToAppear(): void {
    const ctx = getContext();
    this.calMgr = calendarManager.getCalendarManager(ctx);
    // 加载已有日程
    this.loadEvents();
  }

  private async loadEvents(): Promise<void> {
    try {
      const prefs = await dataPreferences.getPreferences(getContext(), 'aggregate_card_prefs');
      const raw = await prefs.get('savedEvents', '');
      if (raw && String(raw).length > 0) {
        const stored: Array<Record<string, Object>> = JSON.parse(String(raw));
        if (Array.isArray(stored)) {
          this.events = stored.map((e) => {
            return {
              title: String(e['title'] ?? ''),
              startTime: Number(e['startTime'] ?? 0),
              endTime: Number(e['endTime'] ?? 0),
              isAllDay: Boolean(e['isAllDay'] ?? true)
            } as SavedEvent;
          });
        }
      }
    } catch (err) {
      hilog.warn(0x0000, 'AggregateCard', 'Load events failed: %{public}s', JSON.stringify(err));
    }
  }

  // 读取传感器累计步数（供步数基线反推使用）
  private async getSensorCumulative(): Promise<number> {
    return new Promise<number>((resolve) => {
      try {
        sensor.once(sensor.SensorId.PEDOMETER, (data: sensor.PedometerResponse) => {
          resolve(data.steps || 0);
        });
      } catch (err) {
        hilog.warn(0x0000, 'AggregateCard', 'Get sensor failed: %{public}s', JSON.stringify(err));
        resolve(0);
      }
      setTimeout(() => resolve(0), 3000);
    });
  }

  private async requestAndSaveToCalendar(event: calendarManager.Event): Promise<void> {
    if (!this.calMgr) return;
    try {
      // 请求运行时权限
      const atManager = abilityAccessCtrl.createAtManager();
      const perms: Permissions[] = ['ohos.permission.WRITE_CALENDAR'];
      const result = await atManager.requestPermissionsFromUser(getContext(), perms);
      if (result && result.authResults && result.authResults[0] === 0) {
        // 用户授权成功，写入系统日历
        this.calMgr.getCalendar((err: BusinessError, cal: calendarManager.Calendar) => {
          if (err) {
            hilog.warn(0x0000, 'AggregateCard', 'getCalendar failed: %{public}s', JSON.stringify(err));
            return;
          }
          cal.addEvent(event, (addErr: BusinessError) => {
            if (addErr) {
              hilog.warn(0x0000, 'AggregateCard', 'addEvent failed: %{public}s', JSON.stringify(addErr));
            } else {
              hilog.info(0x0000, 'AggregateCard', 'Event synced to system calendar');
            }
          });
        });
      } else {
        hilog.info(0x0000, 'AggregateCard', 'Calendar permission denied by user');
      }
    } catch (err) {
      hilog.warn(0x0000, 'AggregateCard', 'Permission request failed: %{public}s', JSON.stringify(err));
    }
  }

  private async saveEvent(): Promise<void> {
    if (!this.title.trim()) {
      this.saveStatus = '请输入日程标题';
      return;
    }

    try {
      const startTime = new Date(this.startDateYear, this.startDateMonth, this.startDateDay,
        this.isAllDay ? 0 : this.startHour, this.isAllDay ? 0 : this.startMinute).getTime();
      const endTime = new Date(this.endDateYear, this.endDateMonth, this.endDateDay,
        this.isAllDay ? 0 : this.endHour, this.isAllDay ? 0 : this.endMinute,
        0).getTime();
      // 全天日程取次日零点（系统日历标准格式）
      const calEndTime = this.isAllDay ? endTime + 86400000 : endTime;

      const event: calendarManager.Event = {
        title: this.title.trim(),
        startTime: startTime,
        endTime: calEndTime,
        isAllDay: this.isAllDay,
        type: calendarManager.EventType.NORMAL,
        reminderTime: this.isAllDay ? [60 * 24] : [30],
        description: ''
      };

      // 1. 写入 Preferences（卡片读取用，可靠路径）
      const savedEvent: SavedEvent = {
        title: this.title.trim(),
        startTime: startTime,
        endTime: endTime,
        isAllDay: this.isAllDay
      };
      await this.saveEventToPrefs(savedEvent);

      // 2. 尝试写入系统日历（用 callback 方式）
      const calEvent: calendarManager.Event = {
        title: this.title.trim(),
        startTime: startTime,
        endTime: calEndTime,
        isAllDay: this.isAllDay,
        type: calendarManager.EventType.NORMAL,
        reminderTime: this.isAllDay ? [60 * 24] : [30],
        description: ''
      };
      // 请求系统日历写入权限，允许后才同步到系统日历
      this.requestAndSaveToCalendar(calEvent);

      this.saveStatus = '✅ 日程已保存';
      this.title = '';
      // 刷新桌面卡片
      this.refreshCard();
      // 刷新列表
      this.loadEvents();
      setTimeout(() => { this.saveStatus = ''; }, 3000);
    } catch (err) {
      hilog.error(0x0000, 'AggregateCard', 'Save event failed: %{public}s', JSON.stringify(err));
      this.saveStatus = '❌ 保存失败';
      setTimeout(() => { this.saveStatus = ''; }, 3000);
    }
  }

  // 保存日程到 Preferences（卡片能从任意 context 读取）
  private async saveEventToPrefs(event: SavedEvent) {
    try {
      const prefs = await dataPreferences.getPreferences(getContext(), 'aggregate_card_prefs');
      const raw = await prefs.get('savedEvents', '');
      let events: SavedEvent[] = [];
      if (raw && String(raw).length > 0) {
        events = JSON.parse(String(raw));
      }
      events.push(event);
      // 只保留最近 50 条
      if (events.length > 50) events = events.slice(-50);
      await prefs.put('savedEvents', JSON.stringify(events));

      // 保存步数初始值（用户手动输入的"当日当前步数"）
      const userDailySteps = Number(this.initialSteps);
      if (!isNaN(userDailySteps) && userDailySteps > 0) {
        // 反推基线: 传感器累计 - 用户走的步数 = 今日0点的传感器值
        const sensorSteps = await this.getSensorCumulative();
        if (sensorSteps > 0) {
          const baseline = sensorSteps - userDailySteps;
          await prefs.put('stepBaseline', Math.max(0, baseline));
          await prefs.put('stepBaselineDate', new Date().toISOString().slice(0, 10));
          await prefs.put('lastDailySteps', userDailySteps);
        }
        this.initialSteps = '';
      }

      await prefs.flush();
    } catch (err) {
      hilog.error(0x0000, 'AggregateCard', 'Save to prefs failed: %{public}s', JSON.stringify(err));
    }
  }

  // 删除指定日程
  private async deleteEvent(index: number): Promise<void> {
    if (index < 0 || index >= this.events.length) return;
    try {
      this.events.splice(index, 1);
      const prefs = await dataPreferences.getPreferences(getContext(), 'aggregate_card_prefs');
      await prefs.put('savedEvents', JSON.stringify(this.events));
      await prefs.flush();
      this.refreshCard();
    } catch (err) {
      hilog.warn(0x0000, 'AggregateCard', 'Delete event failed: %{public}s', JSON.stringify(err));
    }
  }

  // 保存后立即刷新桌面卡片
  private async refreshCard(): Promise<void> {
    try {
      const prefs = await dataPreferences.getPreferences(getContext().getApplicationContext(), 'aggregate_card_prefs');
      const formId = await prefs.get('activeFormId', '');
      if (!formId || String(formId).length === 0) return;

      const raw = await prefs.get('savedEvents', '');
      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const tomorrowStart = todayStart + 86400000;
      const dayAfterStart = todayStart + 2 * 86400000;

      const todayItems: string[] = [];
      const tomorrowItems: string[] = [];

      if (raw && String(raw).length > 0) {
        const stored: Array<Record<string, Object>> = JSON.parse(String(raw));
        if (Array.isArray(stored)) {
          for (const event of stored) {
            const evt = event as Record<string, Object>;
            const startTime = Number(evt['startTime'] ?? 0);
            const endTime = Number(evt['endTime'] ?? 0);
            const title = String(evt['title'] ?? '');
            if (startTime <= tomorrowStart && endTime >= todayStart) {
              const titles = title.split(/[,，]/).map((s: string) => s.trim()).filter((s: string) => s.length > 0);
              for (const t of titles) {
                if (!todayItems.includes(t)) todayItems.push(t);
              }
            }
            if (startTime <= dayAfterStart && endTime >= tomorrowStart) {
              const titles = title.split(/[,，]/).map((s: string) => s.trim()).filter((s: string) => s.length > 0);
              for (const t of titles) {
                if (!tomorrowItems.includes(t)) tomorrowItems.push(t);
              }
            }
          }
        }
      }

      const todayText = todayItems.length > 0 ? todayItems.map((e: string) => `· ${e}`).join('  ') : '暂无日程';
      const tomorrowText = tomorrowItems.length > 0 ? tomorrowItems.map((e: string) => `· ${e}`).join('  ') : '';

      // 构建卡片数据（读上次缓存的天气和步数，不下山不覆盖真实数据）
      const lastWeather = await prefs.get('lastWeather', '');
      const lastStepText = await prefs.get('lastStepText', '');
      const cardData: Record<string, string> = {
        'date': `${(now.getMonth() + 1).toString().padStart(2, '0')}月${now.getDate().toString().padStart(2, '0')}日 周${['日','一','二','三','四','五','六'][now.getDay()]}`,
        'weather': String(lastWeather || '--°C'),
        'stepText': String(lastStepText || '-- 步'),
        'calendar': todayText,
        'calendarTomorrow': tomorrowText,
      };

      formProvider.updateForm(String(formId), formBindingData.createFormBindingData(cardData))
        .then(() => {
          hilog.info(0x0000, 'AggregateCard', 'Card refreshed after delete');
        })
        .catch((err: Error) => {
          hilog.warn(0x0000, 'AggregateCard', 'UpdateForm failed: %{public}s', JSON.stringify(err));
        });
    } catch (err) {
      hilog.warn(0x0000, 'AggregateCard', 'Refresh card failed: %{public}s', JSON.stringify(err));
    }
  }

  private formatDateStr(year: number, month: number, day: number): string {
    return `${(month + 1).toString().padStart(2, '0')}/${day.toString().padStart(2, '0')}`;
  }

  private formatTime(hour: number, minute: number): string {
    return `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`;
  }

  private formatDate(ts: number): string {
    const d = new Date(ts);
    return `${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getDate().toString().padStart(2, '0')}`;
  }

  private formatDateTime(ts: number): string {
    const d = new Date(ts);
    const h = d.getHours().toString().padStart(2, '0');
    const m = d.getMinutes().toString().padStart(2, '0');
    return `${this.formatDate(ts)} ${h}:${m}`;
  }

  build() {
    Column() {
      Text('聚合卡片')
        .fontSize(22)
        .fontWeight(FontWeight.Bold)
        .width('100%')
        .margin({ top: 8, bottom: 16 })

      // 模式切换
      Row() {
        Button('全天·跨周')
          .type(this.isAllDay ? ButtonType.Capsule : ButtonType.Normal)
          .fontSize(14)
          .backgroundColor(this.isAllDay ? '#007DFF' : 'rgba(255,255,255,0.1)')
          .fontColor(this.isAllDay ? '#FFFFFF' : 'rgba(255,255,255,0.6)')
          .onClick(() => { this.isAllDay = true; })

        Button('特定时间')
          .type(!this.isAllDay ? ButtonType.Capsule : ButtonType.Normal)
          .fontSize(14)
          .backgroundColor(!this.isAllDay ? '#007DFF' : 'rgba(255,255,255,0.1)')
          .fontColor(!this.isAllDay ? '#FFFFFF' : 'rgba(255,255,255,0.6)')
          .margin({ left: 8 })
          .onClick(() => { this.isAllDay = false; })
      }
      .width('100%')
      .margin({ bottom: 12 })

      TextInput({ placeholder: '输入日程标题（多条用逗号隔开）', text: this.title })
        .width('100%')
        .height(44)
        .backgroundColor('rgba(255,255,255,0.08)')
        .borderRadius(10)
        .fontColor('#FFFFFF')
        .placeholderColor('rgba(255,255,255,0.35)')
        .onChange((val: string) => { this.title = val; })
        .margin({ bottom: 12 })

      // 步数初始化（仅首次部署需要，之后自动累计）
      TextInput({ placeholder: '今日步数（首次部署填当前步数，可不填）', text: this.initialSteps })
        .width('100%')
        .height(40)
        .backgroundColor('rgba(255,255,255,0.06)')
        .borderRadius(8)
        .fontColor('#AAAAAA')
        .placeholderColor('rgba(255,255,255,0.25)')
        .type(InputType.Number)
        .onChange((val: string) => { this.initialSteps = val; })
        .margin({ bottom: 12 })

      if (this.isAllDay) {
        // 全天模式：按钮微调日期
        Row() {
          Column() {
            Text('开始').fontSize(12).fontColor('rgba(255,255,255,0.5)')
            Row() {
              Button('◀').width(32).height(32).backgroundColor('rgba(255,255,255,0.1)').borderRadius(16).fontSize(14)
                .onClick(() => {
                  const d = new Date(this.startDateYear, this.startDateMonth, this.startDateDay - 1);
                  this.startDateYear = d.getFullYear();
                  this.startDateMonth = d.getMonth();
                  this.startDateDay = d.getDate();
                })
              Text(this.formatDateStr(this.startDateYear, this.startDateMonth, this.startDateDay))
                .fontSize(16).fontColor('#FFFFFF').width(80).textAlign(TextAlign.Center)
              Button('▶').width(32).height(32).backgroundColor('rgba(255,255,255,0.1)').borderRadius(16).fontSize(14)
                .onClick(() => {
                  const d = new Date(this.startDateYear, this.startDateMonth, this.startDateDay + 1);
                  this.startDateYear = d.getFullYear();
                  this.startDateMonth = d.getMonth();
                  this.startDateDay = d.getDate();
                })
            }
          }
          .layoutWeight(1)

          Column() {
            Text('结束').fontSize(12).fontColor('rgba(255,255,255,0.5)')
            Row() {
              Button('◀').width(32).height(32).backgroundColor('rgba(255,255,255,0.1)').borderRadius(16).fontSize(14)
                .onClick(() => {
                  const d = new Date(this.endDateYear, this.endDateMonth, this.endDateDay - 1);
                  this.endDateYear = d.getFullYear();
                  this.endDateMonth = d.getMonth();
                  this.endDateDay = d.getDate();
                })
              Text(this.formatDateStr(this.endDateYear, this.endDateMonth, this.endDateDay))
                .fontSize(16).fontColor('#FFFFFF').width(80).textAlign(TextAlign.Center)
              Button('▶').width(32).height(32).backgroundColor('rgba(255,255,255,0.1)').borderRadius(16).fontSize(14)
                .onClick(() => {
                  const d = new Date(this.endDateYear, this.endDateMonth, this.endDateDay + 1);
                  this.endDateYear = d.getFullYear();
                  this.endDateMonth = d.getMonth();
                  this.endDateDay = d.getDate();
                })
            }
          }
          .layoutWeight(1)
        }
        .width('100%')
        .margin({ bottom: 12 })
      } else {
        // 特定时间模式：日期 + 起止时间
        Column() {
          Text('日期').fontSize(12).fontColor('rgba(255,255,255,0.5)')
          Row() {
            Button('◀').width(32).height(32).backgroundColor('rgba(255,255,255,0.1)').borderRadius(16).fontSize(14)
              .onClick(() => {
                const d = new Date(this.startDateYear, this.startDateMonth, this.startDateDay - 1);
                this.startDateYear = d.getFullYear();
                this.startDateMonth = d.getMonth();
                this.startDateDay = d.getDate();
                this.endDateYear = this.startDateYear;
                this.endDateMonth = this.startDateMonth;
                this.endDateDay = this.startDateDay;
              })
            Text(this.formatDateStr(this.startDateYear, this.startDateMonth, this.startDateDay))
              .fontSize(16).fontColor('#FFFFFF').width(100).textAlign(TextAlign.Center)
            Button('▶').width(32).height(32).backgroundColor('rgba(255,255,255,0.1)').borderRadius(16).fontSize(14)
              .onClick(() => {
                const d = new Date(this.startDateYear, this.startDateMonth, this.startDateDay + 1);
                this.startDateYear = d.getFullYear();
                this.startDateMonth = d.getMonth();
                this.startDateDay = d.getDate();
                this.endDateYear = this.startDateYear;
                this.endDateMonth = this.startDateMonth;
                this.endDateDay = this.startDateDay;
              })
          }
          .margin({ bottom: 8 })

          Row() {
            Column() {
              Text('开始').fontSize(12).fontColor('rgba(255,255,255,0.5)')
              Row() {
                Button('◀').width(28).height(28).backgroundColor('rgba(255,255,255,0.1)').borderRadius(14).fontSize(12)
                  .onClick(() => { this.startHour = (this.startHour - 1 + 24) % 24; })
                Text(this.formatTime(this.startHour, this.startMinute))
                  .fontSize(16).fontColor('#FFFFFF').width(60).textAlign(TextAlign.Center)
                Button('▶').width(28).height(28).backgroundColor('rgba(255,255,255,0.1)').borderRadius(14).fontSize(12)
                  .onClick(() => { this.startHour = (this.startHour + 1) % 24; })
              }
            }
            .layoutWeight(1)

            Column() {
              Text('结束').fontSize(12).fontColor('rgba(255,255,255,0.5)')
              Row() {
                Button('◀').width(28).height(28).backgroundColor('rgba(255,255,255,0.1)').borderRadius(14).fontSize(12)
                  .onClick(() => { this.endHour = (this.endHour - 1 + 24) % 24; })
                Text(this.formatTime(this.endHour, this.endMinute))
                  .fontSize(16).fontColor('#FFFFFF').width(60).textAlign(TextAlign.Center)
                Button('▶').width(28).height(28).backgroundColor('rgba(255,255,255,0.1)').borderRadius(14).fontSize(12)
                  .onClick(() => { this.endHour = (this.endHour + 1) % 24; })
              }
            }
            .layoutWeight(1)
          }
        }
        .width('100%')
        .margin({ bottom: 12 })
      }

      Row() {
        Button('📌 保存日程')
          .width(140)
          .height(44)
          .backgroundColor('#007DFF')
          .borderRadius(22)
          .fontSize(15)
          .fontWeight(FontWeight.Medium)
          .onClick(() => { this.saveEvent(); })

        if (this.saveStatus.length > 0) {
          Text(this.saveStatus)
            .fontSize(13)
            .fontColor(this.saveStatus.includes('✅') ? '#4CAF50' : '#FF5252')
            .margin({ left: 12 })
        }
      }
      .width('100%')
      .margin({ bottom: 16 })

      // 分隔线
      Divider()
        .strokeWidth(0.5)
        .color('rgba(255, 255, 255, 0.15)')
        .margin({ bottom: 12 })

      // 📋 管理日程列表
      Row() {
        Text('📋 管理日程')
          .fontSize(15)
          .fontWeight(FontWeight.Medium)
          .fontColor('rgba(255,255,255,0.8)')
      }
      .width('100%')
      .margin({ bottom: 8 })

      if (this.events.length === 0) {
        Text('暂无日程')
          .fontSize(13)
          .fontColor('rgba(255,255,255,0.3)')
          .margin({ top: 12 })
      } else {
        List({ space: 8 }) {
          ForEach(this.events, (item: SavedEvent, index?: number) => {
            ListItem() {
              Row() {
                Text(item.isAllDay ? '📅' : '⏰')
                  .fontSize(16)
                  .margin({ right: 8 })

                Column() {
                  Text(item.title)
                    .fontSize(14)
                    .fontColor('#FFFFFF')
                    .lineHeight(20)
                    .maxLines(2)
                    .textOverflow({ overflow: TextOverflow.Ellipsis })

                  Text(item.isAllDay
                    ? `${this.formatDate(item.startTime)} - ${this.formatDate(item.endTime)}`
                    : `${this.formatDateTime(item.startTime)} - ${this.formatDateTime(item.endTime)}`)
                    .fontSize(11)
                    .fontColor('rgba(255,255,255,0.4)')
                    .margin({ top: 2 })
                }
                .layoutWeight(1)

                Button('🗑️')
                  .width(40)
                  .height(40)
                  .backgroundColor('rgba(255,68,68,0.15)')
                  .borderRadius(20)
                  .fontSize(16)
                  .onClick(() => {
                    if (index !== undefined) {
                      this.deleteEvent(index);
                    }
                  })
              }
              .width('100%')
              .padding(10)
              .backgroundColor('rgba(255,255,255,0.06)')
              .borderRadius(10)
            }
          }, (item: SavedEvent, index?: number) => item.title + item.startTime)
        }
        .width('100%')
        .layoutWeight(1)
      }
    }
    .width('100%')
    .height('100%')
    .padding(20)
    .backgroundColor('#0D1117')
  }
}