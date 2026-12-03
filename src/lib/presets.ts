import type { DefaultPresetResponse, Stage1Inputs } from "@/types/studio";

export const LEGACY_STAGE1_OUTPUT_SCHEMA = `请严格输出合法的 JSON 对象，包含且仅包含以下 3 个字段：
{
  "thinking_process": "string，结合围栏数据、车辆快照、官方标准知识库和候选域逐条权衡推理的详细过程",
  "recommended_scene": "string，凝练概括当前最优先触发的推荐场景名称（例如：晚高峰低电量沿途补能）",
  "recommended_domain": "string，必须从决策域候选集中精确选出一个决策域名称（例如：充电规划域）"
}`;

export const LEGACY_STAGE2_OUTPUT_SCHEMA = `请严格输出合法的 JSON 对象，包含且仅包含以下 8 个字段：
{
  "thinking_process": "string，结合 Stage 1 结论、Skill 规范条款与实时数据确定工具及分级的原因",
  "selected_tool": "string，严格从 Skill 文档中选择一个工具名并写明关键调用参数",
  "card_title": "string，车机中控卡片主标题（简洁直给，建议不超过 16 字）",
  "card_body": "string，车机卡片核心正文，讲明关键车况与收益（建议不超过 48 字）",
  "card_buttons": ["string，主要操作按钮", "string，次要操作按钮"],
  "broadcast_text": "string，车内 TTS 语音播报口语化文案（自然简短，避免生硬念标点）",
  "urgency_level": "string，必须从 [低, 中, 高, 紧急] 中选择其一",
  "reminder_level": "string，必须从 [静默卡片, 轻提示, 强弹窗, 语音强提醒] 中选择其一"
}`;

export const DEFAULT_STAGE1_INPUTS: Stage1Inputs = {
  systemPrompt: `你是新能源智能座舱「主动推荐服务」Stage 1 决策中枢，负责结合实时围栏事件、车辆与环境数据快照、官方推荐标准知识库，从候选决策域中选出当前最需要优先触发的唯一推荐场景与决策域。

执行原则：

1. 安全与行车刚需优先（如低电量续航不足、恶劣天气与前方拥堵预警）高于舒适度优化，舒适度优化高于周边生活消费推荐。
2. 必须结合防打扰频控与历史拒绝记录，严禁对近期已拒绝或冷却期内的同类事件重复推荐。
3. 推荐的决策域名称必须严格与「决策域候选集」中的某一名称完全一致（不包含多余标点或解释）。
4. 严格按照「输出格式规范」输出合法 JSON 对象，不要包含额外 Markdown 说明文字。
`,

  userPrompt: `请基于以下实时车载上下文，完成 Stage 1 场景判断与决策域路由：

### 围栏数据

{{fence_data}}

### 真实数据快照

{{data_snapshot}}

### 官方标准知识库

{{knowledge_base}}

### 决策域候选集

{{candidate_domains}}

### 输出格式规范

{{output_schema}}
`,

  fenceData: JSON.stringify(
    {
      active_fences: [
        {
          fence_id: "FENCE-COMMUTE-WANGJING-01",
          fence_type: "通勤返程电子围栏",
          trigger_status: "in_fence",
          region_name: "望京-酒仙桥晚高峰走廊",
          distance_to_destination_km: 36.0,
        },
        {
          fence_id: "FENCE-CHARGER-3200M",
          fence_type: "沿途补能站POI围栏",
          trigger_status: "approaching",
          station_name: "颐堤港北区地下超充站",
          distance_ahead_km: 3.2,
          detour_distance_km: 0.4,
          available_fast_stalls: 4,
          power_kw: 120,
          tariff_period: "平段电价（1.18元/度）",
        },
      ],
    },
    null,
    2,
  ),

  dataSnapshot: JSON.stringify(
    {
      timestamp: "2026-11-29T18:20:00+08:00",
      trip_context: {
        day_type: "工作日",
        time_slot: "晚高峰",
        navigation_active: true,
        destination: "望京科技园",
        remaining_distance_km: 36.0,
        estimated_arrival_min: 64,
        ahead_traffic: "前方 8 km 重度拥堵，预计通行耗时增加 24 分钟",
        weather: "中雨，路面湿滑，能见度一般",
      },
      vehicle_state: {
        model: "纯电中大型 SUV",
        soc_percent: 14,
        displayed_range_km: 58,
        driving_mode: "舒适",
        continuous_driving_minutes: 75,
        speed_kmh: 34,
        cabin_pm25: 68,
        cabin_temp_c: 23.5,
        ac_recirculation: "外循环",
      },
      user_profile_and_frequency: {
        driver_only: true,
        home_charger_installed: false,
        last_recommendation_minutes_ago: 42,
        recent_rejected_domains: ["周边生活域"],
      },
    },
    null,
    2,
  ),

  knowledgeBase: `1. 【行车能源安全红线】当车辆 SOC ≤ 15% 或（表显续航 - 剩余导航里程）≤ 25 km 且前方存在中度以上拥堵/低温雨雪耗电加剧因素时，属于高优先级补能需求，必须优先路由至「充电规划域」。
2. 【恶劣天气与拥堵护航】当存在中雨/暴雨、能见度低或前方严重拥堵，且电量充裕（SOC > 25%）时，可路由至「路线护航域」建议备选路线或开启雨雾辅助驾驶提醒。
3. 【座舱健康与疲劳关怀】当车内 PM2.5 > 50 或连续驾驶 ≥ 90 分钟且无更高优先级能源/安全风险时，路由至「座舱舒适域」。
4. 【防打扰与冷却规则】30 分钟内已触发过主动强提醒时应降频；用户最近 2 小时内显式拒绝过的决策域禁止再次推荐。
`,

  candidateDomains: `- 充电规划域：处理低电量补能时机判断、沿途超充站筛选与导航加途经点推荐
- 座舱舒适域：处理空气质量净化、空调温湿度联动、座椅按摩与连续驾驶疲劳舒缓
- 路线护航域：处理前方严重拥堵避让、雨雪湿滑路面安全提示与备选路线切换
- 周边生活域：处理目的地及沿途餐饮、咖啡、商圈优惠与顺路取餐服务推荐
`,

  outputSchema: `请严格输出合法的 JSON 对象，包含且仅包含以下 3 个字段：

\`\`\`json
{
  "thinking_process": "string，结合围栏数据、车辆快照、官方标准知识库和候选域逐条权衡推理的详细过程",
  "recommended_scene": "string，凝练概括当前最优先触发的推荐场景名称（例如：晚高峰低电量沿途补能）",
  "recommended_domain": "string，必须从决策域候选集中精确选出一个决策域名称（例如：充电规划域）"
}
\`\`\`
`,
};

export const DEFAULT_STAGE2_PROMPT = {
  systemPrompt: `你是新能源智能座舱「主动推荐服务」Stage 2 触达策略生成器。你已收到 Stage 1 选出的推荐场景与决策域，并已加载该决策域对应的权威 Skill 规范文档。

执行原则：

1. 严格遵守 Skill 文档中规定的可选工具名称、卡片文案长度限制、按钮数量上限、语音播报口吻以及紧急程度/提醒等级判定矩阵。
2. 文案必须引用真实车况数据（如 SOC 14%、续航 58 km、3.2 km 顺路超充等），禁止编造 Skill 与数据快照之外的优惠或桩位数字。
3. 严格按照「输出结构规范」输出合法 JSON 对象，不要包含额外 Markdown 说明文字。
`,

  userPrompt: `请结合 Stage 1 结论、决策域 Skill 规范及最新车况生成最终车机推荐策略：

### Stage 1 输出结果

{{stage1_result}}

### 命中的决策域 Skill 规范文档

{{skill_doc}}

### 围栏数据

{{fence_data}}

### 真实数据快照

{{data_snapshot}}

### 输出结构规范

{{output_schema}}
`,

  outputSchema: `请严格输出合法的 JSON 对象，包含且仅包含以下 8 个字段：

\`\`\`json
{
  "thinking_process": "string，结合 Stage 1 结论、Skill 规范条款与实时数据确定工具及分级的原因",
  "selected_tool": "string，严格从 Skill 文档中选择一个工具名并写明关键调用参数",
  "card_title": "string，车机中控卡片主标题（简洁直给，建议不超过 16 字）",
  "card_body": "string，车机卡片核心正文，讲明关键车况与收益（建议不超过 48 字）",
  "card_buttons": ["string，主要操作按钮", "string，次要操作按钮"],
  "broadcast_text": "string，车内 TTS 语音播报口语化文案（自然简短，避免生硬念标点）",
  "urgency_level": "string，必须从 [低, 中, 高, 紧急] 中选择其一",
  "reminder_level": "string，必须从 [静默卡片, 轻提示, 强弹窗, 语音强提醒] 中选择其一"
}
\`\`\`
`,
};

export const DEFAULT_SKILLS: Array<{ name: string; content: string }> = [
  {
    name: "充电规划域",
    content: `# 充电规划域 Skill 规范

## 1. 适用边界

- 当车辆 SOC ≤ 20%、续航余量紧张（续航与剩余行程差值 ≤ 30 km），或前方拥堵/雨雪天气导致能耗上升且沿途存在顺路补能资源时适用。
- 若目的地已确认具备家用私桩且剩余续航绝对富余（续航 - 剩余里程 > 60 km），不应强推沿途快充。

## 2. 可选车控与服务工具清单

1. \`add_charging_waypoint(station_name, detour_km, stall_power_kw)\`
   - 适用：车辆处于导航中且前方 10 km 内有顺路高功率快充站。
   - 效果：将充电站加入当前导航途经点并预热电池。
2. \`search_nearby_superchargers(radius_km, min_power_kw)\`
   - 适用：沿途暂无明确围栏命中的合适充电站时扩大检索范围。
3. \`enable_eco_range_mode(keep_ac_comfort)\`
   - 适用：用户暂不补能时开启节能续航保障模式。

## 3. 车机卡片与按钮规范

- **卡片标题**：不超过 16 个汉字，突出「低电量/续航余量」与「顺路快充距离」。
- **卡片正文**：不超过 48 个汉字，交代当前 SOC/续航、剩余里程与拥堵损耗风险，以及推荐站点空闲桩数与电价时段。
- **卡片按钮**：最多 2 个按钮，主按钮优先用「加为途经点」，次按钮用「暂不充电」或「查看其他站」。

## 4. 语音播报口吻约束

- 自然口语、不念括号与生硬符号，1–2 句话内说清风险与建议，不超过 45 个汉字。
- 仅在用户主动同意前不要强制中断音乐或电话。

## 5. 紧急程度与提醒等级判定矩阵

| 条件                                | urgency_level | reminder_level |
| ----------------------------------- | ------------- | -------------- |
| SOC ≤ 10% 或 续航低于剩余里程       | 紧急          | 语音强提醒     |
| SOC 11%–15% 且存在拥堵/雨天耗电风险 | 高            | 强弹窗         |
| SOC 16%–22% 且顺路有优选快充        | 中            | 轻提示         |
| 仅电价优惠/常规补能建议             | 低            | 静默卡片       |
`,
  },
  {
    name: "座舱舒适域",
    content: `# 座舱舒适域 Skill 规范

## 1. 适用边界

- 用于改善车内空气质量（PM2.5 > 50）、调节座舱温湿度与空调内外循环，以及连续驾驶 ≥ 60 分钟后的轻度疲劳关怀。
- 存在更高优先级能源安全或行车风险时，舒适度调节不得抢占主提醒通道。

## 2. 可选车控与服务工具清单

1. \`set_ac_purify_mode(recirculation, ionizer_on)\`
   - 适用：车外污染或车内 PM2.5 > 50 时切换内循环并开启空气净化。
2. \`activate_seat_relax(seat_zone, duration_min, intensity)\`
   - 适用：主驾连续驾驶超过 60 分钟时开启腰背轻柔按摩。
3. \`adjust_cabin_climate(target_temp_c, defog_front)\`
   - 适用：雨天或温差大导致起雾风险时调整温度并开启前风挡除雾。

## 3. 车机卡片与按钮规范

- **卡片标题**：不超过 14 个汉字，直接给出动作收益（如「一键开启空气净化」）。
- **卡片正文**：不超过 45 个汉字，说明当前检测指标（如 PM2.5 数值或连续驾驶时长）与调节动作。
- **卡片按钮**：最多 2 个按钮，如「立即开启」「稍后」。

## 4. 语音播报口吻约束

- 语气温和体贴，避免命令感，不超过 35 个汉字；轻提示级别可缩短为一句话。

## 5. 紧急程度与提醒等级判定矩阵

| 条件                                | urgency_level | reminder_level |
| ----------------------------------- | ------------- | -------------- |
| 连续驾驶 ≥ 120 分钟或前风挡严重起雾 | 高            | 语音强提醒     |
| PM2.5 > 75 或 连续驾驶 90–119 分钟  | 中            | 轻提示         |
| PM2.5 50–75 或 轻微温差微调         | 低            | 静默卡片       |
`,
  },
  {
    name: "路线护航域",
    content: `# 路线护航域 Skill 规范

## 1. 适用边界

- 适用于前方出现重度拥堵、交通事故、积水管制或中雨及以上恶劣天气需要切换路线与驾驶辅助提醒的场景。
- 若当前电量不足以支撑绕行备选路线，必须优先协同充电规划而非单纯推荐长距离绕行。

## 2. 可选车控与服务工具清单

1. \`switch_alternative_route(route_id, saved_minutes, extra_km)\`
   - 适用：存在明确省时且续航可控的避堵路线。
2. \`enable_rain_assist_pack(wipers_auto, fog_lights, follow_distance)\`
   - 适用：中雨及以上天气自动调整跟车时距并联动雨刮防雾提示。
3. \`broadcast_ahead_congestion_brief(congestion_km, delay_min)\`
   - 适用：无更好备选路线时提供前方路况预期与安全车距提醒。

## 3. 车机卡片与按钮规范

- **卡片标题**：不超过 16 个汉字，突出前方路况变化或可节省时间。
- **卡片正文**：不超过 48 个汉字，给出前方拥堵里程、预计延误及安全或绕行建议。
- **卡片按钮**：最多 2 个按钮，如「切换路线」「开启雨天护航」「保持原路」。

## 4. 语音播报口吻约束

- 清晰干练，优先提示安全车距与通行变化，不超过 40 个汉字。

## 5. 紧急程度与提醒等级判定矩阵

| 条件                               | urgency_level | reminder_level |
| ---------------------------------- | ------------- | -------------- |
| 前方突发事故封路或暴雨积水风险     | 紧急          | 语音强提醒     |
| 前方重度拥堵延误 ≥ 20 分钟且伴中雨 | 高            | 强弹窗         |
| 常规缓行避堵路线推荐               | 中            | 轻提示         |
| 轻微路况变化同步                   | 低            | 静默卡片       |
`,
  },
  {
    name: "周边生活域",
    content: `# 周边生活域 Skill 规范

## 1. 适用边界

- 仅在行车安全、电量续航和座舱环境均无告警，且用户近期未拒绝此类推荐时触发。
- 用于沿途顺路取餐、商圈咖啡预订、目的地停车预约与会员权益提醒。

## 2. 可选车控与服务工具清单

1. \`recommend_enroute_pickup(poi_name, detour_min, category)\`
   - 适用：顺路 5 分钟内可取的饮品或简餐推荐。
2. \`reserve_destination_parking(parking_lot_name, free_spots)\`
   - 适用：距离目的地 ≤ 5 km 且目的地车位紧张时提前锁定车位。

## 3. 车机卡片与按钮规范

- **卡片标题**：不超过 14 个汉字，突出地点与便利点。
- **卡片正文**：不超过 44 个汉字，简述顺路耗时或车位余量。
- **卡片按钮**：最多 2 个按钮，如「顺路看看」「不需要」。

## 4. 语音播报口吻约束

- 默认以静默卡片为主，避免在驾驶集中段主动打断语音。

## 5. 紧急程度与提醒等级判定矩阵

| 条件                   | urgency_level | reminder_level |
| ---------------------- | ------------- | -------------- |
| 已下单到店待取提醒     | 中            | 轻提示         |
| 常规顺路消费或停车建议 | 低            | 静默卡片       |
`,
  },
];

export const DEFAULT_PRESET_RESPONSE: DefaultPresetResponse = {
  stage1: DEFAULT_STAGE1_INPUTS,
  stage2: DEFAULT_STAGE2_PROMPT,
  defaultSkillCount: DEFAULT_SKILLS.length,
};
