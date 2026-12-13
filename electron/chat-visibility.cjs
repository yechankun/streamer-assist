// Applies only to presentation and speech, never to the archive or raffle state.
class ChatVisibility {
  hidden = false;
  revision = 0;
  resumedAt = null;

  set(hidden, revision, now = Date.now()) {
    if (typeof hidden !== "boolean") throw Error("채팅 표시 여부를 확인하세요.");
    // Hiding always wins. A delayed resume from an older window cannot undo it.
    if (!hidden && (!this.hidden || revision !== this.revision))
      throw Error("다른 창에서 채팅 표시 상태를 변경했습니다.");
    this.hidden = hidden;
    this.revision++;
    if (!hidden) this.resumedAt = now;
  }

  allows(row) {
    // Both clocks matter for delayed delivery and for senders ahead of this PC.
    return !!row && !this.hidden && (this.resumedAt === null ||
      row.receivedAt > this.resumedAt && row.timestamp > this.resumedAt);
  }

  project(chat) {
    if (!chat || !this.revision) return chat;
    if (this.hidden) return { ...chat, lastMessage: null, messages: [], messageCount: 0 };
    // Keep the original positions so a filtered, late message cannot make
    // the reader send the previous visible utterance a second time.
    const offset = chat.messageCount - chat.messages.length;
    const messages = chat.messages.flatMap((row, index) =>
      this.allows(row) ? [{ ...row, position: offset + index + 1 }] : []);
    return { ...chat, lastMessage: this.allows(chat.lastMessage) ? chat.lastMessage : null, messages };
  }

  audience(snapshot) {
    const raffle = snapshot.raffle;
    if (!raffle?.winnerChat || !this.revision) return snapshot;
    return { ...snapshot, raffle: { ...raffle, winnerChat: this.project(raffle.winnerChat) } };
  }
}
module.exports = { ChatVisibility };
