import { api, downloadWithAuth } from '../api.js';
import { confirmDialog, esc, icon, openModal, toast } from '../utils.js';

export async function renderSettings(container, ctx) {
  const isAdmin = ctx.user.role === 'admin';
  const settings = await api('/api/settings');
  const users = isAdmin ? await api('/api/users') : [];
  let netInfo = null;
  try { netInfo = await api('/api/system/network-info'); } catch {}

  container.innerHTML = `
    <div class="grid-2" style="margin-bottom:16px">
      <!-- DADOS DA EMPRESA -->
      <div class="card">
        <div class="card-header"><h3 class="card-title">Dados da Loja &amp; Cupom</h3></div>
        <div class="card-body">
          <form id="set-form">
            <div class="field"><label class="label">Nome Fantasia</label><input name="store_name" class="input" value="${esc(settings.store_name || '')}" ${!isAdmin ? 'disabled' : ''} /></div>
            <div class="field"><label class="label">Razão Social</label><input name="store_legal_name" class="input" value="${esc(settings.store_legal_name || '')}" ${!isAdmin ? 'disabled' : ''} /></div>
            <div class="field-row">
              <div class="field"><label class="label">CNPJ</label><input name="store_cnpj" class="input mono" value="${esc(settings.store_cnpj || '')}" ${!isAdmin ? 'disabled' : ''} /></div>
              <div class="field"><label class="label">Inscrição Estadual</label><input name="store_ie" class="input mono" value="${esc(settings.store_ie || '')}" ${!isAdmin ? 'disabled' : ''} /></div>
            </div>
            <div class="field-row">
              <div class="field"><label class="label">Telefone / WhatsApp</label><input name="store_phone" class="input" value="${esc(settings.store_phone || '')}" ${!isAdmin ? 'disabled' : ''} /></div>
              <div class="field">
                <label class="label">Largura Padrão do Cupom</label>
                <select name="receipt_width" class="select" ${!isAdmin ? 'disabled' : ''}>
                  <option value="58mm" ${settings.receipt_width === '58mm' ? 'selected' : ''}>Térmica 58mm</option>
                  <option value="80mm" ${(settings.receipt_width || '80mm') === '80mm' ? 'selected' : ''}>Térmica 80mm</option>
                  <option value="A4" ${settings.receipt_width === 'A4' ? 'selected' : ''}>Folha A4</option>
                </select>
              </div>
            </div>
            <div class="field"><label class="label">Endereço Completo</label><input name="store_address" class="input" value="${esc(settings.store_address || '')}" ${!isAdmin ? 'disabled' : ''} /></div>
            <div class="field-row">
              <div class="field"><label class="label">Chave PIX da Loja</label><input name="pix_key" class="input mono" value="${esc(settings.pix_key || '')}" ${!isAdmin ? 'disabled' : ''} /></div>
              <div class="field"><label class="label">Favorecido PIX</label><input name="pix_name" class="input" value="${esc(settings.pix_name || '')}" ${!isAdmin ? 'disabled' : ''} /></div>
            </div>
            <div class="field"><label class="label">Mensagem de Rodapé do Cupom</label><textarea name="receipt_footer" class="textarea" rows="2" ${!isAdmin ? 'disabled' : ''}>${esc(settings.receipt_footer || '')}</textarea></div>

            <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px">
              <label class="checkbox-label"><input type="checkbox" name="require_open_cash" ${settings.require_open_cash === '1' ? 'checked' : ''} ${!isAdmin ? 'disabled' : ''} /> Exigir caixa aberto para finalizar vendas</label>
              <label class="checkbox-label"><input type="checkbox" name="allow_negative_stock" ${settings.allow_negative_stock === '1' ? 'checked' : ''} ${!isAdmin ? 'disabled' : ''} /> Permitir vender produtos com estoque zerado</label>
            </div>

            ${isAdmin ? `<button type="submit" class="btn btn-primary">${icon('check', 16)} Salvar Configurações</button>` : `<div class="text-muted" style="font-size:12.5px">Somente administradores podem alterar as configurações da loja.</div>`}
          </form>
        </div>
      </div>

      <!-- USUÁRIOS, ACESSO CELULAR & BACKUP -->
      <div style="display:flex;flex-direction:column;gap:16px">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">${icon('smartphone', 16)} Acesso pelo Celular (Câmera / Wi-Fi)</h3>
            ${netInfo?.https_enabled ? '<span class="badge badge-success">HTTPS Ativo</span>' : '<span class="badge badge-warning">Somente HTTP</span>'}
          </div>
          <div class="card-body">
            <p class="text-muted" style="margin-top:0;font-size:13px">Conecte o celular na mesma rede Wi-Fi deste computador e abra o endereço abaixo. Para usar a <strong>câmera ao vivo</strong> no celular, use sempre o link <strong>HTTPS</strong>.</p>
            ${netInfo?.https_enabled && netInfo.https_urls?.length ? `
              <div style="margin-bottom:10px">
                <div class="label" style="margin-bottom:4px">Recomendado — Câmera liberada (HTTPS)</div>
                ${netInfo.https_urls.map(u => `
                  <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
                    <code class="mono fw-700" style="padding:7px 10px;border:1px solid var(--border-strong);border-radius:8px;background:var(--surface-2);flex:1">${esc(u)}</code>
                    <button type="button" class="btn btn-outline btn-sm" data-copy-url="${esc(u)}">${icon('copy', 14)} Copiar</button>
                  </div>
                `).join('')}
                <div class="text-muted" style="font-size:11.5px">Na 1ª vez no celular, toque em <em>Avançado → Continuar / Visitar site</em> para confiar no certificado local.</div>
              </div>
            ` : `
              <div style="padding:10px 12px;border-radius:8px;background:var(--warning-soft);font-size:12.5px;margin-bottom:10px">
                Para liberar a câmera ao vivo no celular, execute <strong>ativar-https-celular.bat</strong> na pasta do sistema e reinicie o servidor.
              </div>
            `}
            ${netInfo?.http_urls?.length ? `
              <div class="label" style="margin-bottom:4px">Alternativo (HTTP)</div>
              <div class="mono text-muted" style="font-size:12.5px">${netInfo.http_urls.map(esc).join(' • ')}</div>
            ` : ''}
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Backup &amp; Restauração</h3>
          </div>
          <div class="card-body">
            <p class="text-muted" style="margin-top:0;font-size:13px">Todos os dados ficam gravados localmente no banco SQLite (<span class="mono">data/pdv.db</span>). Faça backups regulares para segurança.</p>
            ${isAdmin ? `
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button class="btn btn-primary btn-sm" id="bk-sqlite">${icon('download', 15)} Baixar Banco SQLite (.db)</button>
                <button class="btn btn-outline btn-sm" id="bk-json">${icon('download', 15)} Exportar JSON Completo</button>
                <input type="file" id="bk-restore-file" accept=".json" style="display:none" />
                <button class="btn btn-outline btn-sm" id="bk-restore">${icon('upload', 15)} Restaurar JSON</button>
              </div>
            ` : `<div class="text-muted" style="font-size:12.5px">Acesso restrito a administradores.</div>`}
          </div>
        </div>

        ${isAdmin ? `
          <div class="card">
            <div class="card-header">
              <h3 class="card-title">Operadores &amp; Usuários</h3>
              <button class="btn btn-primary btn-sm" id="usr-new">${icon('plus', 14)} Novo Usuário</button>
            </div>
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>Nome</th><th>Usuário</th><th>Perfil</th><th>Status</th><th class="text-right">Ações</th></tr></thead>
                <tbody id="usr-tbody">
                  ${users.map(u => `
                    <tr>
                      <td class="fw-600">${esc(u.name)}</td>
                      <td class="mono">${esc(u.username)}</td>
                      <td>${u.role === 'admin' ? '<span class="badge badge-purple">Admin</span>' : '<span class="badge badge-info">Operador</span>'}</td>
                      <td>${u.active ? '<span class="badge badge-success">Ativo</span>' : '<span class="badge badge-neutral">Inativo</span>'}</td>
                      <td class="text-right"><button class="btn btn-ghost btn-icon btn-sm" data-uedit="${u.id}">${icon('edit', 14)}</button></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        ` : ''}
      </div>
    </div>
  `;

  container.querySelectorAll('[data-copy-url]').forEach(btn => {
    btn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copyUrl);
        toast('Link copiado!', 'success', 1600);
      } catch {
        toast(btn.dataset.copyUrl, 'info', 3500);
      }
    };
  });

  if (isAdmin) {
    container.querySelector('#set-form').onsubmit = async (e) => {
      e.preventDefault();
      const form = e.target;
      const body = Object.fromEntries(new FormData(form).entries());
      body.require_open_cash = form.require_open_cash.checked ? '1' : '0';
      body.allow_negative_stock = form.allow_negative_stock.checked ? '1' : '0';
      try {
        const updated = await api('/api/settings', { method: 'PUT', body });
        ctx.setSettings(updated);
        toast('Configurações salvas!', 'success');
      } catch (err) { toast(err.message, 'error'); }
    };

    container.querySelector('#bk-sqlite').onclick = () => downloadWithAuth('/api/backup/sqlite', 'velopdv-backup.db').catch(e => toast(e.message, 'error'));
    container.querySelector('#bk-json').onclick = () => downloadWithAuth('/api/backup/json', 'velopdv-backup.json').catch(e => toast(e.message, 'error'));

    const rFile = container.querySelector('#bk-restore-file');
    container.querySelector('#bk-restore').onclick = () => rFile.click();
    rFile.onchange = async () => {
      const f = rFile.files[0];
      if (!f) return;
      const ok = await confirmDialog({
        title: 'Restaurar Backup?',
        message: 'ATENÇÃO: os dados atuais serão substituídos pelos dados do arquivo JSON selecionado.',
        confirmText: 'Restaurar Agora', danger: true
      });
      if (!ok) { rFile.value = ''; return; }
      try {
        const parsed = JSON.parse(await f.text());
        await api('/api/backup/restore', { method: 'POST', body: parsed });
        toast('Backup restaurado com sucesso! Recarregando...', 'success');
        setTimeout(() => location.reload(), 900);
      } catch (err) { toast(err.message, 'error'); }
      rFile.value = '';
    };

    const openUserModal = (u = null) => {
      openModal({
        title: u ? `Editar Usuário — ${esc(u.username)}` : 'Novo Usuário',
        size: 'sm',
        bodyHtml: `
          <div class="field"><label class="label">Nome Completo *</label><input id="um-name" class="input" value="${esc(u?.name || '')}" /></div>
          ${!u ? `<div class="field"><label class="label">Usuário (login) *</label><input id="um-user" class="input mono" placeholder="ex: joao" /></div>` : ''}
          <div class="field"><label class="label">${u ? 'Nova Senha (vazio mantém atual)' : 'Senha * (mín. 4 dígitos)'}</label><input id="um-pass" type="password" class="input" /></div>
          <div class="field-row">
            <div class="field"><label class="label">Perfil</label><select id="um-role" class="select"><option value="operador" ${u?.role === 'operador' ? 'selected' : ''}>Operador</option><option value="admin" ${u?.role === 'admin' ? 'selected' : ''}>Administrador</option></select></div>
            <div class="field"><label class="label">PIN rápido</label><input id="um-pin" class="input mono" placeholder="Opcional" /></div>
          </div>
          ${u ? `<label class="checkbox-label"><input type="checkbox" id="um-active" ${u.active ? 'checked' : ''} /> Usuário ativo</label>` : ''}
        `,
        footerHtml: `<button class="btn btn-outline" data-modal-close>Cancelar</button><button class="btn btn-primary" id="um-save">Salvar</button>`,
        onMount: (el, close) => {
          el.querySelector('#um-save').onclick = async () => {
            try {
              if (u) {
                await api(`/api/users/${u.id}`, {
                  method: 'PUT',
                  body: {
                    name: el.querySelector('#um-name').value.trim(),
                    password: el.querySelector('#um-pass').value,
                    role: el.querySelector('#um-role').value,
                    pin: el.querySelector('#um-pin').value.trim(),
                    active: el.querySelector('#um-active').checked ? 1 : 0
                  }
                });
                toast('Usuário atualizado!', 'success');
              } else {
                await api('/api/users', {
                  method: 'POST',
                  body: {
                    name: el.querySelector('#um-name').value.trim(),
                    username: el.querySelector('#um-user').value.trim(),
                    password: el.querySelector('#um-pass').value,
                    role: el.querySelector('#um-role').value,
                    pin: el.querySelector('#um-pin').value.trim()
                  }
                });
                toast('Usuário criado!', 'success');
              }
              close(); renderSettings(container, ctx);
            } catch (err) { toast(err.message, 'error'); }
          };
        }
      });
    };

    container.querySelector('#usr-new').onclick = () => openUserModal(null);
    container.querySelectorAll('[data-uedit]').forEach(b => b.onclick = () => openUserModal(users.find(x => x.id === Number(b.dataset.uedit))));
  }
}
