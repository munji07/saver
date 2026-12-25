module.exports = {
  name: 'ready',
  execute(client) {
    console.log(`[ready] logged in as ${client.user.tag}`);
  },
};
