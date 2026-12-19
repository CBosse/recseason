import { wireDialogSubmission } from './dialog-submit.mjs';
import { FORFEIT_WIN_SCORE, forfeitReason } from './forfeits.mjs';

export function openForfeitEditor(game, save) {
  document.getElementById('forfeit-editor-dialog')?.remove();
  const dialog = document.createElement('dialog'); dialog.id = 'forfeit-editor-dialog'; dialog.className = 'game-editor-dialog'; dialog.setAttribute('aria-labelledby', 'forfeit-editor-title');
  const form = document.createElement('form');
  const heading = document.createElement('h2'); heading.id = 'forfeit-editor-title'; heading.textContent = `Record forfeit: ${game.homeName} vs ${game.awayName}`;
  const hint = document.createElement('p'); hint.className = 'muted';
  hint.textContent = `The game is recorded as a ${FORFEIT_WIN_SCORE}-0 loss for the team that forfeited and counts in the standings.${game.status === 'completed' ? ' This replaces the saved score.' : ''}`;
  const sides = document.createElement('fieldset'); const legend = document.createElement('legend'); legend.textContent = 'Which team forfeited?'; sides.append(legend);
  const radios = [['home', game.homeName], ['away', game.awayName]].map(([value, name]) => {
    const label = document.createElement('label'); label.style.display = 'block';
    const input = document.createElement('input'); input.type = 'radio'; input.name = 'forfeit-side'; input.value = value; input.checked = game.forfeit === value;
    label.append(input, ` ${name}`); sides.append(label); return input;
  });
  const noteLabel = document.createElement('label'); noteLabel.textContent = 'Note (optional)';
  const note = document.createElement('input'); note.type = 'text'; note.maxLength = 200; note.placeholder = 'For example: only six players showed';
  noteLabel.append(note);
  const error = document.createElement('p'); error.setAttribute('role', 'alert');
  const actions = document.createElement('div'); actions.className = 'game-editor-actions';
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'btn btn-ghost'; cancel.textContent = 'Cancel'; cancel.onclick = () => dialog.close();
  const submit = document.createElement('button'); submit.className = 'btn btn-primary'; submit.textContent = 'Record forfeit';
  actions.append(cancel, submit); form.append(heading, hint, sides, noteLabel, error, actions);
  wireDialogSubmission({ dialog, form, error, controls: [...radios, note, cancel, submit], save,
    read: () => {
      const side = radios.find(input => input.checked)?.value;
      if (!side) throw new Error('Choose the team that forfeited.');
      return { side, reason: forfeitReason(game, side, note.value) };
    },
  });
  dialog.append(form); document.body.append(dialog); dialog.addEventListener('close', () => dialog.remove(), { once: true }); dialog.showModal();
}
