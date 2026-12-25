const analysisService = require('../services/analysisService');
const configService = require('../services/configService');

module.exports = {
  name: 'messageUpdate',
  async execute(_oldMessage, newMessage) {
    if (newMessage.partial) {
      try {
        await newMessage.fetch();
      } catch {
        return;
      }
    }
    if (!newMessage.guild) return;
    if (configService.getSetting(newMessage.guild.id, 'check_edits') === '0') return;
    // 수정 시에도 가입 조건·채널·중복 여부를 다시 판정한다.
    await analysisService.handleMessage(newMessage);
  },
};
