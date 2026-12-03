const info = require('./platform-info.json');

// Copy only the current admission targets, never the historical data sources.
function platformNames(platforms) {
  return [...new Set(platforms || [])]
    .map(platform => platform === 'demo' ? '테스트' : info[platform]?.label)
    .filter(Boolean).join('·');
}

function onlyDemo(platforms){return Array.isArray(platforms)&&platforms.length>0&&platforms.every(platform=>platform==='demo');}
module.exports = { platformNames,onlyDemo };
