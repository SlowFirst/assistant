// 菜品库：只收录常见、便宜、能自己做或容易买到的。
// 硬约束靠标签过滤，不靠模型判断——过敏写错的代价太大。
//
// tags: 含有的过敏原（蛋/奶/麸质/大豆/海鲜/花生/坚果）
// flags: 特殊人群要避开的属性（生食/酒精/咖啡因/油炸）
// cost: 一人份大致花费（元）

export const MEALS = [
  // --- 早餐 ---
  { id: 'oat-egg', name: '燕麦粥 + 水煮蛋', meals: ['breakfast'], cost: 6, protein: 'mid', veg: false, tags: ['麸质', '蛋'], flags: [], cook: true },
  { id: 'soy-bun', name: '豆浆 + 全麦馒头', meals: ['breakfast'], cost: 5, protein: 'mid', veg: false, tags: ['大豆', '麸质'], flags: [], cook: false },
  { id: 'egg-pancake', name: '鸡蛋饼 + 牛奶', meals: ['breakfast'], cost: 10, protein: 'mid', veg: false, tags: ['蛋', '奶', '麸质'], flags: [], cook: true },
  { id: 'millet-pickle', name: '小米粥 + 咸菜', meals: ['breakfast'], cost: 4, protein: 'low', veg: false, tags: [], flags: [], cook: true },
  { id: 'yogurt-banana', name: '酸奶 + 香蕉', meals: ['breakfast'], cost: 8, protein: 'mid', veg: false, tags: ['奶'], flags: [], cook: false },
  { id: 'rice-noodle-soup', name: '汤米粉 + 青菜', meals: ['breakfast'], cost: 9, protein: 'low', veg: true, tags: [], flags: [], cook: false },

  // --- 午餐 ---
  { id: 'tomato-egg-rice', name: '番茄鸡蛋盖饭', meals: ['lunch'], cost: 18, protein: 'mid', veg: true, tags: ['蛋'], flags: [], cook: true },
  { id: 'chicken-salad', name: '鸡胸肉沙拉', meals: ['lunch'], cost: 22, protein: 'high', veg: true, tags: [], flags: [], cook: true },
  { id: 'beef-noodle', name: '牛肉面', meals: ['lunch'], cost: 20, protein: 'mid', veg: false, tags: ['麸质'], flags: [], cook: false },
  { id: 'steamed-fish-rice', name: '清蒸鱼 + 米饭', meals: ['lunch'], cost: 25, protein: 'high', veg: false, tags: ['海鲜'], flags: [], cook: true },
  { id: 'potato-greens-rice', name: '土豆丝 + 炒青菜 + 米饭', meals: ['lunch'], cost: 12, protein: 'low', veg: true, tags: [], flags: [], cook: true },
  { id: 'tofu-bowl', name: '豆腐盖饭', meals: ['lunch'], cost: 14, protein: 'mid', veg: true, tags: ['大豆'], flags: [], cook: true },

  // --- 晚餐 ---
  { id: 'tofu-veg-pot', name: '豆腐青菜煲 + 米饭', meals: ['dinner'], cost: 15, protein: 'mid', veg: true, tags: ['大豆'], flags: [], cook: true },
  { id: 'mushroom-chicken-porridge', name: '香菇鸡肉粥', meals: ['dinner'], cost: 14, protein: 'mid', veg: false, tags: [], flags: [], cook: true },
  { id: 'shrimp-egg', name: '虾仁炒蛋 + 米饭', meals: ['dinner'], cost: 20, protein: 'high', veg: false, tags: ['海鲜', '蛋'], flags: [], cook: true },
  { id: 'wintermelon-rib', name: '冬瓜排骨汤 + 米饭', meals: ['dinner'], cost: 18, protein: 'mid', veg: true, tags: [], flags: [], cook: true },
  { id: 'tomato-beef', name: '番茄牛腩 + 米饭', meals: ['dinner'], cost: 26, protein: 'high', veg: true, tags: [], flags: [], cook: true },
  { id: 'cold-noodle', name: '凉拌面 + 黄瓜', meals: ['dinner'], cost: 10, protein: 'low', veg: true, tags: ['麸质'], flags: [], cook: true },
];

export const ALLERGEN_WORDS = ['花生', '坚果', '海鲜', '虾', '蟹', '蛋', '奶', '麸质', '小麦', '大豆'];
