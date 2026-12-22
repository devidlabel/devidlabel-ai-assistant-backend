#!/usr/bin/env python3
"""Genera ops/amazon/create/prokeds-1222.json (SHOES, parent+figli) da dati Shopify verificati.
Origine CN = regola Davide (Pro-Keds made in China). Composizione da descrizione Shopify.
Input: /tmp/prokeds.json (query Shopify), eligible-dump.json (prezzi/qty), contacts.json."""
import json,re,copy,sys
M="APJ6JRA9NG5V4"
T=json.load(open('ops/amazon/create/shoes1.json')); T=T['items'] if isinstance(T,dict) else T
par_t=next(i for i in T if i['sku']=='4B12_HYPER_U3027_PARENT')
chi_t=next(i for i in T if i['sku']=='4B12_HYPER_U3027_40_EU')
el={x['s']:x for x in json.load(open('ops/amazon/jobs/results/eligible-dump.json'))}
ct=json.load(open('ops/amazon/gpsr-fix/contacts.json'))['pro-keds']
ps=json.load(open('/tmp/prokeds.json'))
def t(v): return [{"value":v,"language_tag":"it_IT","marketplace_id":M}]
def a(v): return [{"value":v,"marketplace_id":M}]
def ean_ok(e):
    e=re.sub(r'\D','',e or '')
    if len(e)!=13: return False
    s=sum(int(c)*(1 if i%2==0 else 3) for i,c in enumerate(e[:12])); return (10-s%10)%10==int(e[12])
items=[]
for p in ps:
    txt=re.sub(r'\s+',' ',re.sub('<[^>]+>',' ',p['descriptionHtml'])).strip()
    comp=re.search(r'Composizione:(.*?)(?:Una sneaker|$)',txt); comp=comp.group(1).strip() if comp else ''
    up=re.search(r'Tomaia ([^;]+);',comp); lin=re.search(r'fodera ([^;]+);',comp); sol=re.search(r'suola esterna ([^.;]+)',comp)
    if not (up and lin and sol): print('skip (no composition evidence)',p['title']); continue
    up,lin,sol=up.group(1).strip(),lin.group(1).strip(),sol.group(1).strip()
    dep=(p['dep'] or {}).get('reference',{}).get('displayName')
    male= dep=='Uomo'; female= dep=='Donna'
    if not(male or female): print('skip (department)',p['title']); continue
    color=p['title'].replace('Royal Classic','').strip()
    model='Royal Classic'
    mfull=f"{model} {color}"
    who='Uomo' if male else 'Donna'
    suede='suede' in up.lower()
    mat='Pelle e Suede' if suede else 'Pelle'
    vs=[v for v in p['variants']['nodes'] if v['sku'] in el and int(el[v['sku']]['q'] or 0)>0 and v['barcodes']['nodes'] and ean_ok(v['barcodes']['nodes'][0]['value'])]
    if not vs: continue
    code=re.sub(r'_[0-9]+$','',vs[0]['sku'])
    psku=code+'_PARENT'
    imgs=[m['image']['url'] for m in p['media']['nodes'] if m.get('image')]
    # description: testo Shopify (evidenza) senza ripetere codici interni
    desc=re.sub(r'\s*Codice (modello|materiale|colore):\s*\S+','',txt.split('Caratteristiche principali')[0]).strip()
    facts=f"Modello {model}, colore {color}. Tomaia: {up}. Fodera: {lin}. Suola: {sol}."
    bullets=[f"PRO-KEDS {model.upper()} {color.upper()}: sneaker bassa {who.lower()} con tomaia in {mat.lower()}, dal design heritage nato nel 1949",
      f"TOMAIA: {up}",
      f"FODERA: {lin}. SUOLA ESTERNA: {sol}",
      "VESTIBILITÀ WIDE: maggiore spazio nella zona dell'avampiede per un comfort quotidiano",
      "COLLEZIONE AUTUNNO/INVERNO 2026-2027: silhouette classica del brand, facile da abbinare a denim e look urban"]
    def common(base):
        b=copy.deepcopy(base); A=b['attributes']
        A['brand']=t('Pro-Keds'); A['manufacturer']=t('Pro-keds International S.r.l.')
        A['model_name']=t(mfull); A['model_number']=a(mfull)
        A['country_of_origin']=a('CN')
        A['material']=t(mat); A['outer']=[{"material":[{"value":mat,"language_tag":"it_IT"}],"marketplace_id":M}]
        A['inner']=[{"material":[{"value":"Pelle","language_tag":"it_IT"}],"marketplace_id":M}]
        A['sole_material']=t('Gomma'); A['lining_description']=t(lin)
        A['leather_type']=t('Pelle')
        A['bullet_point']=[{"value":v,"language_tag":"it_IT","marketplace_id":M} for v in bullets]
        A['product_description']=t(f"<p>{desc}</p><p>{facts}</p>")
        A['generic_keyword']=t(f"sneakers scarpe basse Pro-Keds {who.lower()} pelle royal classic")
        A['target_gender']=a('male' if male else 'female')
        A['compliance_age_range']=a('men' if male else 'women')
        A['compliance_upper_material']=a('animal_leather')
        A['gpsr_manufacturer_reference']=[{"gpsr_manufacturer_email_address":ct['mfr'],"marketplace_id":M}]
        A['dsa_responsible_party_address']=a(ct['rp'])
        A['item_name']=t(f"Pro-Keds {model} {color} Sneakers {who} in {mat}")
        for k in [k for k in A if k.startswith('main_product_image') or k.startswith('other_product_image')]: del A[k]
        for n,u in enumerate(imgs[:6]):
            A['main_product_image_locator' if n==0 else f'other_product_image_locator_{n}']=[{"media_location":u,"marketplace_id":M}]
        return b
    pr=common(par_t); pr['sku']=psku
    pr['attributes'].pop('child_parent_sku_relationship',None)
    items.append(pr)
    for v in vs:
        sz=re.search(r'(\d+)',v['selectedOptions'][0]['value']).group(1)
        c=common(chi_t); c['sku']=v['sku']; A=c['attributes']
        x=el[v['sku']]
        A['item_name']=t(f"Pro-Keds {model} {color} Sneakers {who} in {mat} - {color} - {sz}")
        A['color']=t(color)
        A['footwear_size']=[{"size_system":"eu_footwear_size_system","size_class":"numeric","size":f"numeric_{sz}","age_group":"adult","width":"medium","gender":"men" if male else "women","marketplace_id":M}]
        A['externally_assigned_product_identifier']=[{"type":"ean","value":re.sub(r'\D','',v['barcodes']['nodes'][0]['value']),"marketplace_id":M}]
        A['purchasable_offer']=[{"marketplace_id":M,"currency":"EUR","our_price":[{"schedule":[{"value_with_tax":x['ap']}]}]}]
        A['list_price']=[{"currency":"EUR","value_with_tax":max(x['ap'],float(x.get('c') or x['ap'])),"marketplace_id":M}]
        A['fulfillment_availability']=[{"fulfillment_channel_code":"DEFAULT","quantity":int(x['q']),"marketplace_id":M}]
        A['child_parent_sku_relationship']=[{"child_relationship_type":"variation","parent_sku":psku,"marketplace_id":M}]
        items.append(c)
    print(p['title'],who,mat,len(vs),'children',psku)
pr_list=[i for i in items if i['attributes'].get('parentage_level',[{}])[0].get('value')=='parent']
# parent list_price deve esistere come nel template (rimane)
json.dump({"items":items},open('ops/amazon/create/prokeds-1222.json','w'),ensure_ascii=False)
print('items',len(items),'parents',len(pr_list))
