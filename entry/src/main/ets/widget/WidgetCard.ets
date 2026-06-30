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

// 聚合卡片 - 2×4 桌面卡片 UI — 里程碑版（2026-07-01定稿）
@Entry
@Component
struct WidgetCard {
  @LocalStorageProp('date') date: string = '加载中...';
  @LocalStorageProp('weather') weather: string = '--°C';
  @LocalStorageProp('stepText') stepText: string = '0 步';
  @LocalStorageProp('calendar') calendar: string = '暂无日程';
  @LocalStorageProp('calendarTomorrow') calendarTomorrow: string = '';

  build() {
    Column() {
      // Row 1: 日期（左）| 天气+城市（右）
      Row() {
        Text(this.date || '')
          .fontSize(14)
          .fontWeight(FontWeight.Bold)
          .fontColor('#FFFFFF')

        Text(this.weather || '--°C')
          .fontSize(14)
          .fontWeight(FontWeight.Bold)
          .fontColor('#FFFFFF')
      }
      .width('100%')
      .justifyContent(FlexAlign.SpaceBetween)
      .margin({ bottom: 2 })

      // Row 2: 步数（右对齐，22号蓝色）
      Text('🏃 ' + (this.stepText || '0 步'))
        .fontSize(22)
        .fontWeight(FontWeight.Bold)
        .fontColor('#7EB8FF')
        .width('100%')
        .textAlign(TextAlign.End)
        .margin({ bottom: 4 })

      Divider()
        .strokeWidth(0.5)
        .color('rgba(255, 255, 255, 0.12)')
        .margin({ bottom: 4 })

      Text('📋 ' + (this.calendar || '暂无日程'))
        .fontSize(12)
        .fontColor('rgba(255, 255, 255, 0.85)')
        .lineHeight(17)
        .width('100%')

      if (this.calendarTomorrow && this.calendarTomorrow.length > 0) {
        Divider()
          .strokeWidth(0.5)
          .color('rgba(255, 255, 255, 0.08)')
          .margin({ top: 3, bottom: 3 })

        Text('📋 明日 ' + this.calendarTomorrow)
          .fontSize(12)
          .fontColor('rgba(255, 255, 255, 0.6)')
          .lineHeight(17)
          .width('100%')
          .maxLines(10)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
      }
    }
    .width('100%')
    .height('100%')
    .padding(12)
    .backgroundColor('#141928')
    .borderRadius(18)
    .border({ width: 0.5, color: 'rgba(255, 255, 255, 0.08)' })
    .onClick(() => {
      postCardAction(this, {
        action: 'router',
        abilityName: 'EntryAbility',
        params: {}
      })
    })
  }
}