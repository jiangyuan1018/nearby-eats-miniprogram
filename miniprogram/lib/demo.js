// 所有名称、餐馆地址和落点都是教学样本。距离按所选样本中心到样本落点计算。
const landmarks = [
  { id: 'demo-metro', name: '人民广场站', city: '上海市', address: '上海 · 示例地铁口', latitude: 31.2329, longitude: 121.4751 },
  { id: 'demo-plaza', name: '人民广场', city: '上海市', address: '上海 · 示例广场东侧', latitude: 31.2317, longitude: 121.4769 }
]

const restaurants = [
  { id: 'demo-noodles', name: '阿禾面馆', category: '面馆', address: '示例街区 · 北街 12 号', latitude: 31.23442, longitude: 121.47582 },
  { id: 'demo-rice', name: '半碗巷小炒', category: '家常菜', address: '示例街区 · 南巷 8 号', latitude: 31.2304, longitude: 121.47509 },
  { id: 'demo-dumplings', name: '月牙饺子铺', category: '饺子馆', address: '示例街区 · 东街 36 号', latitude: 31.23357, longitude: 121.47866 },
  { id: 'demo-bistro', name: '山野定食', category: '日式定食', address: '示例街区 · 西巷 5 号', latitude: 31.23389, longitude: 121.47233 },
  { id: 'demo-curry', name: '一勺咖喱', category: '咖喱饭', address: '示例街区 · 南街 21 号', latitude: 31.22938, longitude: 121.47777 }
]

function distanceMeters(from, to) {
  const radians = Math.PI / 180
  const dy = (to.latitude - from.latitude) * radians
  const dx = (to.longitude - from.longitude) * radians
  const halfChord = Math.sin(dy / 2) ** 2 +
    Math.cos(from.latitude * radians) * Math.cos(to.latitude * radians) * Math.sin(dx / 2) ** 2
  return Math.round(12742000 * Math.asin(Math.sqrt(halfChord)))
}

function findLandmarks(city, keyword) {
  return landmarks.filter(place =>
    (city === place.city || city + '市' === place.city) &&
    (place.name.includes(keyword) || place.address.includes(keyword))
  )
}

function findRestaurants(center) {
  return restaurants.map(place => ({ ...place, distance: distanceMeters(center, place) }))
    .filter(place => place.distance <= 800)
}

// 在一张正北朝上、4:3 的局部位置图上按比例标点。画幅随两点间距调整。
function plotPositions(center, place) {
  const radians = Math.PI / 180
  const east = (place.longitude - center.longitude) * Math.cos(center.latitude * radians)
  const north = place.latitude - center.latitude
  const width = Math.max(Math.abs(east), Math.abs(north) * 4 / 3, 0.0001) / 0.54
  const dx = 50 * east / width
  const dy = 50 * north / (width * 3 / 4)
  return { centerX: 50 - dx, centerY: 50 + dy, placeX: 50 + dx, placeY: 50 - dy }
}

module.exports = { defaultCenter: landmarks[0], findLandmarks, findRestaurants, plotPositions }
