// Applies only to presentation and speech, never to the archive or raffle state.
class VisibilityGate {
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
}

// Only explicit eye actions allocate a gate. The same platform account uses
// the same opaque key in the roster, the history viewer and a winning draw.
class ChatVisibility extends VisibilityGate {
  people = new Map();

  setPerson(key, hidden, revision, now) {
    if (!key || this.hidden) throw Error("채팅 표시 상태를 다시 확인하세요.");
    const gate = this.people.get(key) ?? new VisibilityGate();
    gate.set(hidden, revision, now);
    this.people.set(key, gate);
  }

  isHidden(key) {
    return this.hidden || this.people.get(key)?.hidden === true;
  }

  allows(row, key) {
    return super.allows(row) && this.people.get(key)?.allows(row) !== false;
  }

  project(chat, key = chat?.participant?.key) {
    const gate = this.people.get(key);
    if (!chat || (!this.revision && !gate)) return chat;
    const view = gate ? { ...chat, visibility: { hidden: gate.hidden, revision: gate.revision } } : chat;
    if (this.hidden || gate?.hidden) return { ...view, lastMessage: null, messages: [], messageCount: 0 };
    // Keep the original positions so a filtered, late message cannot make
    // the reader send the previous visible utterance a second time.
    const offset = chat.messageCount - chat.messages.length;
    const messages = chat.messages.flatMap((row, index) =>
      this.allows(row, key) ? [{ ...row, position: offset + index + 1 }] : []);
    return { ...view, lastMessage: this.allows(chat.lastMessage, key) ? chat.lastMessage : null, messages };
  }

  audience(snapshot, winnerKey) {
    const raffle = snapshot.raffle;
    if (!raffle?.winnerChat) return snapshot;
    const winnerChat = this.project(raffle.winnerChat, winnerKey);
    return winnerChat === raffle.winnerChat ? snapshot : { ...snapshot, raffle: { ...raffle, winnerChat } };
  }
}
module.exports = { ChatVisibility };
