import keiki from "@onkeiki/eve";

// Mounts POST /keiki/v1/dispatch. Keiki pushes each inbound iMessage/SMS turn
// there, and completed replies are delivered back to the user's thread.
// One eve app serves every persona: each persona is its own Keiki agent.
export default keiki({});
