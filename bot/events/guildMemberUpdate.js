const triggerService = require('../services/triggerService');

module.exports = {
  name: 'guildMemberUpdate',
  async execute(oldMember, newMember) {
    await triggerService.handleMemberUpdate(oldMember, newMember);
  },
};
