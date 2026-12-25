const analysisService = require('../services/analysisService');

module.exports = {
  name: 'messageCreate',
  async execute(message) {
    await analysisService.handleMessage(message);
  },
};
