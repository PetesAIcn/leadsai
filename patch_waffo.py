import io

p = 'public/index.html'
s = open(p, encoding='utf-8').read()

# 1. "What you get" card: institutional contacts only
old = '''    <div class="card"><div class="ic">📞</div><h3>Verified public contacts</h3><p>Reach decision-makers with phone numbers, emails and websites collected from public, published sources.</p></div>'''
new = '''    <div class="card"><div class="ic">📞</div><h3>Institutional contacts</h3><p>The organisation's role inbox (procurement@, tenders@, info@), its switchboard number and its official website — taken from the published record itself. No personal mobile numbers, private mailboxes or social handles.</p></div>'''
assert old in s
s = s.replace(old, new, 1)

# 2. sources lead sentence: keep 4 sources, state the contact policy
old2 = '''      <p class="lead">We do not buy private contact databases or resell scraped personal data. Everything starts from records that are already public.</p>'''
new2 = '''      <p class="lead">We do not buy private contact databases or resell scraped personal data. Everything starts from records that are already public, and we only keep the organisation-level contact data those records contain.</p>'''
assert old2 in s
s = s.replace(old2, new2, 1)

# 3. new "Contact fields" + "Export CSV" sections before FAQ
fields = '''<section class="block" id="fields"><div class="wrap">
  <div class="center">
    <div class="eyebrow">Contact fields</div>
    <h2>Exactly what one credit unlocks</h2>
    <p class="lead">A contact here is a business record, not a personal profile. The workspace, "My contacts" and the CSV export all carry the same field set — nothing extra is added at export time.</p>
  </div>
  <div class="cards">
    <div class="card"><div class="ic">✅</div><h3>What you receive</h3>
      <ul style="margin:10px 0 0;padding-left:18px;font-size:13.5px;line-height:1.85;color:#4b5563">
        <li><strong>Organisation</strong> — name, country and sector (CPV or category where published)</li>
        <li><strong>Institutional role email</strong> — a generic company mailbox such as procurement@, tenders@, info@ or jobs@</li>
        <li><strong>Office switchboard number</strong> — the organisation's main published line</li>
        <li><strong>Official website</strong> — the company site, or the public entry point the record came from</li>
        <li><strong>Provenance</strong> — source link, publication date and notice or job ID, so every field can be verified</li>
      </ul>
    </div>
    <div class="card"><div class="ic">🚫</div><h3>What we never provide</h3>
      <ul style="margin:10px 0 0;padding-left:18px;font-size:13.5px;line-height:1.85;color:#4b5563">
        <li>Personal mobile numbers or private direct lines</li>
        <li>Private mailboxes of named individuals (firstname.lastname@)</li>
        <li>Personal social accounts or personal profile pages</li>
        <li>Home addresses, dates of birth or personal profiles of any kind</li>
        <li>Named persons appear only when the published notice itself signs a contact — then only the name and job title exactly as published, never an inferred or enriched personal address</li>
      </ul>
    </div>
  </div>
</div></section>

<section class="block alt" id="csv"><div class="wrap">
  <div class="center">
    <div class="eyebrow">Export CSV</div>
    <h2>The export carries the same columns. It is not a mailing list.</h2>
  </div>
  <div class="cmp-wrap"><table class="cmp">
    <thead><tr><th>Column</th><th>Content</th><th>Personal data</th></tr></thead>
    <tbody>
      <tr><td>company</td><td>Organisation name</td><td class="yes">No</td></tr>
      <tr><td>country · sector</td><td>Market and CPV / category</td><td class="yes">No</td></tr>
      <tr><td>role_email</td><td>Generic company mailbox published by the organisation</td><td class="yes">No</td></tr>
      <tr><td>office_phone</td><td>Organisation switchboard number</td><td class="yes">No</td></tr>
      <tr><td>website</td><td>Official site or public entry point</td><td class="yes">No</td></tr>
      <tr><td>source_url · notice_id · published_date</td><td>Provenance of the record</td><td class="yes">No</td></tr>
      <tr><td>signal</td><td>Buyer / hiring / prospect label</td><td class="yes">No</td></tr>
    </tbody>
  </table></div>
  <p style="color:var(--muted);font-size:13.5px;margin-top:16px;text-align:center">The export is for your own B2B outreach. Bulk unsolicited email marketing and resale of the file are prohibited by our <a href="/terms/">Terms of Service</a>.</p>
</div></section>

'''
anchor = '<section class="block" id="faq">'
assert anchor in s
s = s.replace(anchor, fields + anchor, 1)

# 4. FAQ entries
faq_anchor = '''    <details><summary>How does contact unlocking work?<span class="pm">+</span></summary>'''
faq_new = '''    <details><summary>What exactly do I get when I spend a credit on a contact?<span class="pm">+</span></summary><p>A business-level contact record: the organisation's role inbox (procurement@, tenders@, info@), its switchboard office number, its official website, plus the source link, publication date and notice or job ID. We never return personal mobile numbers, private mailboxes of named individuals or social handles. A named person appears only when the public notice signs them, and then only the name and job title as published. The workspace, "My contacts" and Export CSV all use this same field set.</p></details>
    <details><summary>What does Export CSV contain, and may I email that list?<span class="pm">+</span></summary><p>Export CSV writes the columns you already unlocked — company, country, sector, role email, office phone, website, source URL, notice ID, published date and signal. It adds no extra fields and holds no personal contact data. Use it for your own B2B outreach; bulk unsolicited email marketing or reselling the file is not permitted under our <a href="/terms/">Terms of Service</a>.</p></details>
'''
assert faq_anchor in s
s = s.replace(faq_anchor, faq_new + faq_anchor, 1)

# 5. JSON-LD entries
ld_anchor = '''        {
          "@type": "Question",
          "name": "How does contact unlocking work?",'''
ld_new = '''        {
          "@type": "Question",
          "name": "What exactly do I get when I spend a credit on a contact?",
          "acceptedAnswer": { "@type": "Answer", "text": "A business-level contact record: the organisation's role inbox (procurement@, tenders@, info@), its switchboard office number, its official website, plus the source link, publication date and notice or job ID. We never return personal mobile numbers, private mailboxes of named individuals or social handles. A named person appears only when the public notice signs them, and then only the name and job title as published." }
        },
        {
          "@type": "Question",
          "name": "What does Export CSV contain?",
          "acceptedAnswer": { "@type": "Answer", "text": "The columns you already unlocked: company, country, sector, role email, office phone, website, source URL, notice ID, published date and signal. No extra fields and no personal contact data. Bulk unsolicited email marketing or resale of the file is prohibited by our Terms." }
        },
'''
assert ld_anchor in s
s = s.replace(ld_anchor, ld_new + ld_anchor, 1)

# 6. footer nav link
old6 = '''<a href="/app/">Workspace</a><a href="#faq">FAQ</a>'''
new6 = '''<a href="/app/">Workspace</a><a href="#fields">Contact fields</a><a href="#faq">FAQ</a>'''
assert old6 in s
s = s.replace(old6, new6, 1)

open(p, 'w', encoding='utf-8').write(s)
print('index.html ok')

# ---- privacy ----
p2 = 'public/privacy/index.html'
t = open(p2, encoding='utf-8').read()
old = '''  <p>The lead records surfaced in the Service are collected from free, publicly accessible sources (EU TED, Greenhouse, RemoteOK and Ashby). These records relate to businesses and publicly published contacts, not to our account users.</p>'''
new = '''  <p>The lead records surfaced in the Service are built from four free, publicly accessible sources: EU TED public procurement notices, and the public career pages and job boards of Greenhouse, RemoteOK and Ashby. Each record relates to an organisation and to the contact details that the organisation published itself — not to our account users.</p>
  <p><strong>What a record contains:</strong> organisation name, country, sector, an institutional role email (a generic company mailbox such as procurement@ or info@), an office switchboard telephone number, the organisation's official website, and the source link, publication date and notice or job identifier.</p>
  <p><strong>What we do not collect or provide:</strong> personal mobile numbers, private mailboxes of named individuals, personal social accounts or profile pages, home addresses and dates of birth. We do not enrich these records from data brokers, do not cross-match them to build profiles of individuals, and do not create or sell mailing lists. Where a published notice itself signs a contact person, we retain that name and job title exactly as published and nothing more.</p>
  <p><strong>Legal basis:</strong> legitimate interests (Art. 6(1)(f) GDPR) in providing business-to-business contact information that the source organisation has already chosen to publish. Processing is minimised to organisational role contacts. Any person may request access, correction or removal of a record that concerns them at <a href="mailto:ai@leadsai.cc">ai@leadsai.cc</a>; we assess each request and remove or amend the record within 30 days where justified.</p>'''
assert old in t
t = t.replace(old, new, 1)
open(p2, 'w', encoding='utf-8').write(t)
print('privacy ok')

# ---- app ----
p3 = 'public/app/index.html'
a = open(p3, encoding='utf-8').read()
o3 = '<div class="s">email · phone · profile</div>'
n3 = '<div class="s">role email · office phone · website</div>'
assert o3 in a
a = a.replace(o3, n3, 1)
o4 = '''<div class="hero"><div><h1>My contacts</h1><p>Every contact you have unlocked. Unlock once, keep forever — reopen, copy or export them any time without spending credits again.</p></div></div>'''
n4 = '''<div class="hero"><div><h1>My contacts</h1><p>Every contact you have unlocked. Unlock once, keep forever — reopen, copy or export them any time without spending credits again. <span style="color:var(--muted)">Fields are the institutional set: role email, office switchboard number and official website, with the source link and publication date. Export CSV writes the same columns and contains no personal contact data.</span></p></div></div>'''
assert o4 in a
a = a.replace(o4, n4, 1)
open(p3, 'w', encoding='utf-8').write(a)
print('app ok')

# ---- llms.txt ----
p4 = 'public/llms.txt'
l = open(p4, encoding='utf-8').read()
o5 = "- Data sources: EU TED public procurement notices, Greenhouse career pages, RemoteOK job boards and OpenStreetMap business listings"
n5 = "- Data sources: EU TED public procurement notices, Greenhouse career pages, RemoteOK job boards and Ashby career pages (four sources, all free and publicly accessible)"
assert o5 in l
l = l.replace(o5, n5, 1)
o6 = "- Lead types: buyer signals, business prospects, hiring signals and neutral records"
n6 = ("- Lead types: buyer signals, business prospects, hiring signals and neutral records\n"
      "- Contact fields after unlocking: organisation name, country, sector, institutional role email (procurement@, info@), office switchboard number, official website, plus source link, publication date and notice or job ID\n"
      "- Never provided: personal mobile numbers, private mailboxes of named individuals, personal social accounts or profile pages, home addresses and dates of birth. A named person appears only when the published notice itself signs them, and then only name and job title as published\n"
      "- Export CSV: the same columns as above; no personal contact data, no mailing list")
assert o6 in l
l = l.replace(o6, n6, 1)
open(p4, 'w', encoding='utf-8').write(l)
print('llms ok')

# ---- terms ----
p5 = 'public/terms/index.html'
g = open(p5, encoding='utf-8').read()
o7 = '''<p>Lead data is collected from public sources. You may use the leads and contacts you unlock for legitimate business outreach.'''
n7 = '''<p>Lead data is collected from public sources. Contacts are organisational — an institutional role email, an office switchboard number and an official website. We do not supply personal mobile numbers, private mailboxes of named individuals or personal social accounts. You may use the leads and contacts you unlock for legitimate business outreach.'''
assert o7 in g
g = g.replace(o7, n7, 1)
open(p5, 'w', encoding='utf-8').write(g)
print('terms ok')
