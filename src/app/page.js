'use client';
import { useState, useEffect } from 'react';
import { supabase } from './utils/supabaseClient';
import Login from './components/Login';
import CostingForm from './components/CostingForm';
import CostingSummary from './components/CostingSummary';
import Settings from './components/Settings';

const FALLBACK_PREFIXES = {
  'Dining Tables': 'DT',
  'Center Tables': 'CT',
  'Console Tables': 'CON',
  'Nesting Table': 'NT',
  'End Tables': 'ET',
  'Benches': 'BNC',
  'Sofas': 'SOF',
  'Chairs': 'CHR',
  'High Stools': 'HST',
  'Beds': 'BED',
  'Custom': 'CUS'
};

const SHIPPING_PCT_KEY = 'arovan_shipping_pct';
const SHIPPING_MIN_CAP_KEY = 'arovan_shipping_min_cap';

// ROLE-BASED ACCESS LISTS (Lowercase)
const ADMIN_EMAILS = ['arovan011@gmail.com', 'blrstore_admin@arovan.in'];
const FREELANCER_EMAILS = ['freelancer@arovan.com'];

// Helper: Convert whole inches into compact Ft + In string (e.g., 72 -> 6'L or 66 -> 5'6"L)
const toFtInLabel = (val, axis) => {
  const totalIn = Math.round(Number(val) || 0);
  if (!totalIn) return null;
  const ft = Math.floor(totalIn / 12);
  const inc = totalIn % 12;
  const ftInStr = ft > 0 ? (inc > 0 ? `${ft}'${inc}"` : `${ft}'`) : `${inc}"`;
  return `${ftInStr}${axis}`;
};

// Helper: Extract storage file name from a Supabase public URL
const extractStorageFileName = (url) => {
  if (!url || !url.includes('/product-images/')) return null;
  return url.split('/product-images/')[1] || null;
};

export default function Home() {
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);

  // App Master States
  const [activeView, setActiveView] = useState('workspace');
  const [categoryMaster, setCategoryMaster] = useState([]);
  const [woodMaster, setWoodMaster] = useState([]);
  const [addonsMaster, setAddonsMaster] = useState([]);
  const [categoryWoodRules, setCategoryWoodRules] = useState([]);
  const [productLibrary, setProductLibrary] = useState([]);
  const [shippingPercent, setShippingPercent] = useState(5);
  const [minShippingCap, setMinShippingCap] = useState(1300);
  const [dataLoading, setDataLoading] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState('');

  // Library UI States
  const [searchQuery, setSearchQuery] = useState('');
  const [openCategories, setOpenCategories] = useState({});
  const [editingSku, setEditingSku] = useState(null);

  // Track temporary session image uploads & original product image during edits
  const [pendingUploads, setPendingUploads] = useState([]);
  const [originalEditImage, setOriginalEditImage] = useState('');

  // Admin Presentation Toggle ("Client View") & Per-Product Reveal Map
  const [clientViewMode, setClientViewMode] = useState(false);
  const [revealedPrices, setRevealedPrices] = useState({});

  // Form State
  const [formData, setFormData] = useState({
    category: 'Dining Tables',
    sku: '',
    seater: '',
    name: '',
    image_base64: '',
    notes: '',
    inspiration: '',
    dimShape: 'rectangular',
    dimLength: '',
    dimWidth: '',
    dimHeight: '',
    woodTypeId: '',
    woodCft: '',
    multiplier: '',
    secondaryWood: null,
    packagingCost: '',
    addons: [],
    lastConfiguredPrice: 0,
    priceHistory: []
  });

  // Load persisted shipping config on mount
  useEffect(() => {
    try {
      const savedPct = localStorage.getItem(SHIPPING_PCT_KEY);
      if (savedPct !== null && !isNaN(parseFloat(savedPct))) {
        setShippingPercent(Math.max(0, parseFloat(savedPct)));
      }
      const savedCap = localStorage.getItem(SHIPPING_MIN_CAP_KEY);
      if (savedCap !== null && !isNaN(parseFloat(savedCap))) {
        setMinShippingCap(Math.max(0, parseFloat(savedCap)));
      }
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }, []);

  const handleShippingConfigChange = ({ shippingPercent: nextPct, minShippingCap: nextCap }) => {
    const cleanPct = Math.max(0, parseFloat(nextPct) || 0);
    const cleanCap = Math.max(0, parseFloat(nextCap) || 0);
    setShippingPercent(cleanPct);
    setMinShippingCap(cleanCap);
    try {
      localStorage.setItem(SHIPPING_PCT_KEY, String(cleanPct));
      localStorage.setItem(SHIPPING_MIN_CAP_KEY, String(cleanCap));
    } catch {
      // Ignore storage errors
    }
  };

  // Determine User Role
  const userEmail = session?.user?.email?.toLowerCase() || '';
  const isAdmin = ADMIN_EMAILS.includes(userEmail);
  const isFreelancer = FREELANCER_EMAILS.includes(userEmail);
  const isShowroom = session && !isAdmin && !isFreelancer;

  // Hide prices by default for Showroom users OR when Admin toggles Client View ON
  const defaultHidePrices = isShowroom || (isAdmin && clientViewMode);

  // 1. MONITOR AUTH SESSION
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setAuthLoading(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });

    return () => subscription.unsubscribe();
  }, []);

  // Force non-admins into Library view
  useEffect(() => {
    if (session && !isAdmin) {
      setActiveView('library');
    }
  }, [session, isAdmin]);

  // 2. FETCH MASTER DATA
  useEffect(() => {
    if (session) {
      fetchAllMasterData();
    }
  }, [session]);

  const getPrefixForCategory = (category, catList = categoryMaster) => {
    const matched = (catList || []).find(c => c.name === category);
    if (matched?.sku_prefix) return matched.sku_prefix.toUpperCase();
    return FALLBACK_PREFIXES[category] || category.slice(0, 3).toUpperCase() || 'PRD';
  };

  const generateSmartSku = (
    category,
    existingProducts = productLibrary,
    catList = categoryMaster
  ) => {
    const prefix = getPrefixForCategory(category, catList);
    const matchingNumbers = existingProducts
      .map(p => p.sku)
      .filter(sku => sku && sku.startsWith(`${prefix}-`))
      .map(sku => parseInt(sku.replace(`${prefix}-`, ''), 10))
      .filter(num => !isNaN(num));

    const nextNum = matchingNumbers.length > 0 ? Math.max(...matchingNumbers) + 1 : 1;
    return `${prefix}-${String(nextNum).padStart(3, '0')}`;
  };

  const lookupRuleMultiplier = (cat, woodId, rulesList = categoryWoodRules) => {
    const match = (rulesList || []).find(
      r => r.category === cat && String(r.wood_type_id) === String(woodId)
    );
    return match ? String(match.multiplier) : '';
  };

  const fetchAllMasterData = async () => {
    setDataLoading(true);
    try {
      const [catsRes, woodsRes, addonsRes, rulesRes, productsRes] = await Promise.all([
        supabase.from('category_master').select('*').order('sort_order', { ascending: true }),
        supabase.from('wood_master').select('*').order('name'),
        supabase.from('addons_master').select('*').order('id'),
        supabase.from('category_wood_rules').select('*').order('category'),
        supabase.from('product_master').select('*').order('modified_at', { ascending: false })
      ]);

      const cats = catsRes.data || [];
      const woods = woodsRes.data || [];
      const addons = addonsRes.data || [];
      const rules = rulesRes.data || [];
      const products = productsRes.data || [];

      setCategoryMaster(cats);
      setWoodMaster(woods);
      setAddonsMaster(addons);
      setCategoryWoodRules(rules);
      setProductLibrary(products);
      setLastSyncTime(
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      );

      setFormData(prev => {
        const defaultCat =
          cats.length > 0 && !cats.some(c => c.name === prev.category)
            ? cats[0].name
            : prev.category;
        const defaultWoodId = prev.woodTypeId || woods[0]?.id || '';
        const defaultMult =
          prev.multiplier !== ''
            ? prev.multiplier
            : lookupRuleMultiplier(defaultCat, defaultWoodId, rules);

        return {
          ...prev,
          category: defaultCat,
          woodTypeId: defaultWoodId,
          multiplier: defaultMult,
          sku: prev.sku || generateSmartSku(defaultCat, products, cats)
        };
      });
    } catch (err) {
      console.error('Error fetching master data:', err);
    } finally {
      setDataLoading(false);
    }
  };

  // --- SAFE STORAGE CLEANUP HELPER ---
  const removeUnusedStorageImages = async (urlsToRemove, activeSkuToIgnore = null) => {
    const filesToDelete = urlsToRemove
      .filter(Boolean)
      .filter(url => {
        const usedElsewhere = productLibrary.some(
          p => p.sku !== activeSkuToIgnore && p.image_base64 === url
        );
        return !usedElsewhere;
      })
      .map(extractStorageFileName)
      .filter(Boolean);

    if (filesToDelete.length > 0) {
      await supabase.storage.from('product-images').remove(filesToDelete);
    }
  };

  const handleTrackUpload = (newUrl) => {
    setPendingUploads(prev => [...prev, newUrl]);
  };

  // --- LIVE DYNAMIC ERP PRICE CALCULATOR (18% GST + SHIPPING W/ MIN CAP + NEAREST ₹1,000) ---
  const calculateDynamicPrice = (product) => {
    const cft = parseFloat(product.wood_cft) || 0;
    const mult = parseFloat(product.multiplier) || 0;
    const baseWoodCost = cft * mult;

    const sec = product.secondary_wood;
    const secCft = sec ? parseFloat(sec.wood_cft) || 0 : 0;
    const secMult = sec ? parseFloat(sec.multiplier) || 0 : 0;
    const secWoodCost = secCft * secMult;

    const miscList = Array.isArray(product.addons) ? product.addons : [];
    const addonsCost = miscList.reduce((sum, item) => {
      const master = addonsMaster.find(a => a.id === item.addon_id);
      const isCushion = master?.name?.toLowerCase().includes('cushion');
      const isPerUnit = master?.pricing_type === 'per_unit' && !isCushion;

      const enteredVal = parseFloat(item.qty) || 0;
      const count = parseFloat(item.count ?? 1) || 0;

      const itemCost = isCushion
        ? enteredVal * count
        : isPerUnit
        ? enteredVal * (master?.rate || 0)
        : enteredVal;

      return sum + itemCost;
    }, 0);

    const packagingCost = parseFloat(product.packaging_cost) || 0;

    const rawSubtotal = baseWoodCost + secWoodCost + addonsCost + packagingCost;
    const rawInclGst = rawSubtotal * 1.18;
    const quotePrice = rawInclGst > 0 ? Math.ceil(rawInclGst / 1000) * 1000 : 0;
    const exGstPrice = quotePrice > 0 ? Math.round(quotePrice / 1.18) : 0;

    const cleanShipPct = Math.max(0, parseFloat(shippingPercent) || 0);
    const cleanMinCap = Math.max(0, parseFloat(minShippingCap) || 0);
    const pctShipping = Math.round((quotePrice * cleanShipPct) / 100);
    const shippingCost = quotePrice > 0 ? Math.max(cleanMinCap, pctShipping) : 0;
    const rawTotal = quotePrice + shippingCost;
    const totalPrice = rawTotal > 0 ? Math.ceil(rawTotal / 1000) * 1000 : 0;

    return { quotePrice, exGstPrice, shippingCost, totalPrice };
  };

  // --- FORM ACTIONS ---
  const handleCategoryChange = (newCategory) => {
    if (!editingSku) {
      setFormData(prev => ({
        ...prev,
        category: newCategory,
        sku: generateSmartSku(newCategory)
      }));
    }
  };

  const handleResetForm = async () => {
    if (pendingUploads.length > 0) {
      await removeUnusedStorageImages(pendingUploads);
      setPendingUploads([]);
    }
    setOriginalEditImage('');
    setEditingSku(null);

    const defaultCat = categoryMaster[0]?.name || 'Dining Tables';
    const defaultWood = woodMaster[0]?.id || '';
    setFormData({
      category: defaultCat,
      sku: generateSmartSku(defaultCat),
      seater: '',
      name: '',
      image_base64: '',
      notes: '',
      inspiration: '',
      dimShape: 'rectangular',
      dimLength: '',
      dimWidth: '',
      dimHeight: '',
      woodTypeId: defaultWood,
      woodCft: '',
      multiplier: lookupRuleMultiplier(defaultCat, defaultWood),
      secondaryWood: null,
      packagingCost: '',
      addons: [],
      lastConfiguredPrice: 0,
      priceHistory: []
    });
  };

  const handleSaveProduct = async (calculatedSellPrice) => {
    const cleanSku = formData.sku.trim().toUpperCase();
    if (!cleanSku || !formData.name.trim()) {
      alert('Please enter both a SKU and a Product Name before saving.');
      return;
    }

    if (!parseFloat(formData.multiplier)) {
      alert('Please enter a Multiplier (₹/CFT) before saving.');
      return;
    }

    const existingProduct = productLibrary.find(p => p.sku === cleanSku);
    if (existingProduct && editingSku !== cleanSku) {
      alert(`SKU "${cleanSku}" already exists in the Library. Please use a unique SKU.`);
      return;
    }

    const existingHistory = Array.isArray(existingProduct?.price_history)
      ? existingProduct.price_history
      : [];
    const oldQuotePrice = existingProduct
      ? calculateDynamicPrice(existingProduct).quotePrice
      : 0;

    let updatedHistory = existingHistory;
    if (existingProduct && oldQuotePrice > 0 && oldQuotePrice !== calculatedSellPrice) {
      const logEntry = {
        price: calculatedSellPrice,
        prev_price: oldQuotePrice,
        reason: 'Manual save',
        date: new Date().toLocaleDateString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: '2-digit'
        })
      };
      updatedHistory = [logEntry, ...existingHistory].slice(0, 3);
    }

    const activeShape = formData.dimShape || 'rectangular';
    const parsedLen = formData.dimLength ? Math.round(parseFloat(formData.dimLength)) : null;
    const parsedWid =
      activeShape === 'round'
        ? parsedLen
        : formData.dimWidth
        ? Math.round(parseFloat(formData.dimWidth))
        : null;
    const parsedHei = formData.dimHeight ? Math.round(parseFloat(formData.dimHeight)) : null;

    const parsedSeater = formData.seater ? Math.max(1, Math.round(parseInt(formData.seater, 10) || 0)) : null;

    const secCftVal = formData.secondaryWood ? parseFloat(formData.secondaryWood.wood_cft) || 0 : 0;
    const secMultVal = formData.secondaryWood ? parseFloat(formData.secondaryWood.multiplier) || 0 : 0;
    const cleanSecondaryWood =
      formData.secondaryWood && (secCftVal > 0 || secMultVal > 0)
        ? {
            wood_type_id: parseInt(formData.secondaryWood.wood_type_id, 10) || null,
            wood_cft: secCftVal,
            multiplier: secMultVal
          }
        : null;

    const basePayload = {
      sku: cleanSku,
      category: formData.category,
      name: formData.name.trim(),
      image_base64: formData.image_base64 || null,
      notes: formData.notes.trim(),
      inspiration: formData.inspiration.trim(),
      dim_length: parsedLen,
      dim_width: parsedWid,
      dim_height: parsedHei,
      wood_type_id: parseInt(formData.woodTypeId, 10) || null,
      wood_cft: parseFloat(formData.woodCft) || 0,
      multiplier: parseFloat(formData.multiplier) || 0,
      rattan_sqft: 0,
      cushion_qty: 0,
      packaging_cost: parseFloat(formData.packagingCost) || 0,
      addons: Array.isArray(formData.addons) ? formData.addons : [],
      estimated_selling_price: calculatedSellPrice,
      price_history: updatedHistory,
      modified_at: new Date().toISOString()
    };

    const extendedPayload = {
      ...basePayload,
      dim_shape: activeShape,
      secondary_wood: cleanSecondaryWood,
      seater: parsedSeater
    };

    try {
      let { error } = await supabase.from('product_master').upsert(extendedPayload);

      if (error) {
        const msg = (error.message || '').toLowerCase();
        if (msg.includes('seater') || msg.includes('secondary_wood') || msg.includes('dim_shape')) {
          const fallbackPayload = { ...basePayload };
          if (!msg.includes('dim_shape')) fallbackPayload.dim_shape = activeShape;
          if (!msg.includes('secondary_wood')) fallbackPayload.secondary_wood = cleanSecondaryWood;
          if (!msg.includes('seater')) fallbackPayload.seater = parsedSeater;

          const retry1 = await supabase.from('product_master').upsert(fallbackPayload);
          if (retry1.error) {
            const retry2 = await supabase.from('product_master').upsert(basePayload);
            error = retry2.error;
          } else {
            error = null;
          }
        }
      }

      if (error) throw error;

      if (editingSku && editingSku !== cleanSku) {
        await supabase.from('product_master').delete().eq('sku', editingSku);
      }

      const discardedUploads = pendingUploads.filter(url => url !== formData.image_base64);
      if (originalEditImage && originalEditImage !== formData.image_base64) {
        discardedUploads.push(originalEditImage);
      }
      if (discardedUploads.length > 0) {
        await removeUnusedStorageImages(discardedUploads, cleanSku);
      }

      setPendingUploads([]);
      setOriginalEditImage(formData.image_base64 || '');
      setEditingSku(cleanSku);
      setFormData(prev => ({
        ...prev,
        seater: parsedSeater ? String(parsedSeater) : '',
        secondaryWood: cleanSecondaryWood,
        lastConfiguredPrice: calculatedSellPrice,
        priceHistory: updatedHistory
      }));

      alert(`Product ${cleanSku} saved successfully!`);
      await fetchAllMasterData();
    } catch (err) {
      console.error('Save error:', err);
      alert('Error saving product: ' + err.message);
    }
  };

  // --- LIBRARY CARD ACTIONS ---
  const handleEditProduct = async (product) => {
    if (pendingUploads.length > 0) {
      await removeUnusedStorageImages(pendingUploads);
      setPendingUploads([]);
    }
    setEditingSku(product.sku);
    setOriginalEditImage(product.image_base64 || '');
    const currentCalc = calculateDynamicPrice(product).quotePrice;

    setFormData({
      category: product.category || categoryMaster[0]?.name || 'Dining Tables',
      sku: product.sku,
      seater: product.seater ? String(product.seater) : '',
      name: product.name || '',
      image_base64: product.image_base64 || '',
      notes: product.notes || '',
      inspiration: product.inspiration || '',
      dimShape: product.dim_shape || 'rectangular',
      dimLength: product.dim_length ? String(Math.round(product.dim_length)) : '',
      dimWidth: product.dim_width ? String(Math.round(product.dim_width)) : '',
      dimHeight: product.dim_height ? String(Math.round(product.dim_height)) : '',
      woodTypeId: product.wood_type_id || woodMaster[0]?.id || '',
      woodCft: product.wood_cft || '',
      multiplier: product.multiplier || '',
      secondaryWood: product.secondary_wood || null,
      packagingCost: product.packaging_cost || '',
      addons: Array.isArray(product.addons) ? product.addons : [],
      lastConfiguredPrice: product.estimated_selling_price || currentCalc,
      priceHistory: Array.isArray(product.price_history) ? product.price_history : []
    });
    setActiveView('workspace');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDuplicateProduct = async (product) => {
    if (pendingUploads.length > 0) {
      await removeUnusedStorageImages(pendingUploads);
      setPendingUploads([]);
    }
    const newSku = generateSmartSku(product.category);
    setEditingSku(null);
    setOriginalEditImage('');
    setFormData({
      category: product.category || categoryMaster[0]?.name || 'Dining Tables',
      sku: newSku,
      seater: product.seater ? String(product.seater) : '',
      name: `${product.name} (Copy)`,
      image_base64: '',
      notes: product.notes || '',
      inspiration: product.inspiration || '',
      dimShape: product.dim_shape || 'rectangular',
      dimLength: product.dim_length ? String(Math.round(product.dim_length)) : '',
      dimWidth: product.dim_width ? String(Math.round(product.dim_width)) : '',
      dimHeight: product.dim_height ? String(Math.round(product.dim_height)) : '',
      woodTypeId: product.wood_type_id || woodMaster[0]?.id || '',
      woodCft: product.wood_cft || '',
      multiplier: product.multiplier || '',
      secondaryWood: product.secondary_wood || null,
      packagingCost: product.packaging_cost || '',
      addons: Array.isArray(product.addons) ? product.addons : [],
      lastConfiguredPrice: 0,
      priceHistory: []
    });
    setActiveView('workspace');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeleteProduct = async (sku, imageUrl) => {
    if (!confirm(`Are you sure you want to permanently delete ${sku}?`)) return;

    try {
      const { error } = await supabase.from('product_master').delete().eq('sku', sku);
      if (error) throw error;

      if (imageUrl) {
        await removeUnusedStorageImages([imageUrl], sku);
      }

      if (editingSku === sku) {
        await handleResetForm();
      }
      await fetchAllMasterData();
    } catch (err) {
      console.error('Delete error:', err);
      alert('Failed to delete product: ' + err.message);
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    window.location.reload();
  };

  const handleToggleClientView = (checked) => {
    setClientViewMode(checked);
    setRevealedPrices({});
  };

  const toggleSingleProductPrice = (sku) => {
    setRevealedPrices(prev => ({
      ...prev,
      [sku]: !prev[sku]
    }));
  };

  // --- LIBRARY FILTERING & GROUPING ---
  const filteredProducts = productLibrary.filter(p => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return true;
    const woodName = woodMaster.find(w => w.id === p.wood_type_id)?.name?.toLowerCase() || '';
    const secWoodName = p.secondary_wood?.wood_type_id
      ? woodMaster.find(w => String(w.id) === String(p.secondary_wood.wood_type_id))?.name?.toLowerCase() || ''
      : '';
    const seaterLabel = p.seater ? `${p.seater}s ${p.seater} seater` : '';
    return (
      p.sku?.toLowerCase().includes(q) ||
      p.name?.toLowerCase().includes(q) ||
      p.category?.toLowerCase().includes(q) ||
      woodName.includes(q) ||
      secWoodName.includes(q) ||
      seaterLabel.includes(q) ||
      p.notes?.toLowerCase().includes(q)
    );
  });

  const groupedByCategory = filteredProducts.reduce((acc, product) => {
    const cat = product.category || 'Uncategorized';
    if (!acc[cat]) acc[cat] = [];
    acc[cat].push(product);
    return acc;
  }, {});

  const toggleCategoryAccordion = (cat) => {
    setOpenCategories(prev => ({ ...prev, [cat]: !prev[cat] }));
  };

  // --- RENDER GATES ---
  if (authLoading) {
    return (
      <div className="flex items-center justify-center bg-[#f4f1eb] min-h-screen">
        <p className="text-xs font-bold uppercase tracking-widest text-[#746b61]">
          Verifying Session...
        </p>
      </div>
    );
  }

  if (!session) {
    return <Login />;
  }

  if (dataLoading && woodMaster.length === 0 && categoryMaster.length === 0) {
    return (
      <div className="flex items-center justify-center bg-[#f4f1eb] min-h-screen">
        <p className="text-xs font-bold uppercase tracking-widest text-[#746b61]">
          Syncing Arovan Cloud Engine...
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f4f1eb] text-[#171512]">
      {/* PREMIUM RESPONSIVE HEADER */}
      <header className="bg-white border-b border-[#e1d8cd] sticky top-0 z-30 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          {/* Brand Logo + Subtitle */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3.5">
              <img
                src="/Logo_1600x900.jpeg"
                alt="Arovan"
                className="h-9 sm:h-11 w-auto object-contain"
              />
              <div className="hidden sm:block h-7 w-px bg-[#e1d8cd]" />
              <div className="hidden sm:block">
                <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#171512]">
                  Product Master
                </p>
                <p className="text-[10px] text-[#746b61]">
                  {isAdmin ? 'Admin Engine' : isFreelancer ? 'Contractor Access' : 'Showroom Lookbook'}
                </p>
              </div>
            </div>

            {/* Mobile Sign Out */}
            <button
              onClick={handleSignOut}
              className="md:hidden px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider border border-[#dcd3c9] rounded-full text-[#5c5349] hover:bg-red-50 hover:text-red-600 transition"
            >
              Sign Out
            </button>
          </div>

          {/* Navigation Tabs & Admin Controls */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1 md:pb-0 no-scrollbar">
            {isAdmin && (
              <button
                onClick={() => setActiveView('workspace')}
                className={`shrink-0 px-4 py-2 text-xs font-bold uppercase tracking-wider rounded-full md:rounded-none md:border-b-2 transition ${
                  activeView === 'workspace'
                    ? 'bg-[#171512] text-white md:bg-transparent md:text-[#171512] md:border-[#171512]'
                    : 'bg-[#f4f1eb] text-[#746b61] md:bg-transparent md:border-transparent hover:text-[#171512]'
                }`}
              >
                Workspace
              </button>
            )}

            <button
              onClick={() => setActiveView('library')}
              className={`shrink-0 px-4 py-2 text-xs font-bold uppercase tracking-wider rounded-full md:rounded-none md:border-b-2 transition ${
                activeView === 'library'
                  ? 'bg-[#171512] text-white md:bg-transparent md:text-[#171512] md:border-[#171512]'
                  : 'bg-[#f4f1eb] text-[#746b61] md:bg-transparent md:border-transparent hover:text-[#171512]'
              }`}
            >
              Library ({productLibrary.length})
            </button>

            {isAdmin && (
              <button
                onClick={() => setActiveView('settings')}
                className={`shrink-0 flex items-center gap-1.5 px-4 py-2 text-xs font-bold uppercase tracking-wider rounded-full md:rounded-none md:border-b-2 transition ${
                  activeView === 'settings'
                    ? 'bg-[#171512] text-white md:bg-transparent md:text-[#171512] md:border-[#171512]'
                    : 'bg-[#f4f1eb] text-[#746b61] md:bg-transparent md:border-transparent hover:text-[#171512]'
                }`}
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                  />
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                  />
                </svg>
                Settings
              </button>
            )}

            {/* Admin "Client View" Toggle Switch */}
            {isAdmin && (
              <label className="shrink-0 flex items-center gap-2 ml-2 px-3 py-1.5 bg-[#faf8f5] border border-[#e1d8cd] rounded-full cursor-pointer select-none">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#5c5349]">
                  Client View
                </span>
                <input
                  type="checkbox"
                  checked={clientViewMode}
                  onChange={(e) => handleToggleClientView(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-8 h-4 bg-[#dcd3c9] rounded-full peer peer-checked:bg-[#171512] relative transition after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:w-3 after:h-3 after:rounded-full after:transition-all peer-checked:after:translate-x-4" />
              </label>
            )}

            {/* Desktop Sign Out */}
            <button
              onClick={handleSignOut}
              className="hidden md:inline-block ml-2 px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-wider border border-[#dcd3c9] rounded-md text-[#5c5349] hover:bg-red-50 hover:text-red-600 transition"
            >
              Sign Out
            </button>
          </div>
        </div>
      </header>

      {/* MAIN CONTENT CONTAINER */}
      <main className="max-w-7xl mx-auto px-4 sm:px-8 py-8">
        {/* VIEW 1: WORKSPACE (ADMIN ONLY) */}
        {activeView === 'workspace' && isAdmin && (
          <div>
            {editingSku && (
              <div className="mb-5 px-4 py-3 bg-[#171512] text-white rounded-md flex items-center justify-between text-xs">
                <span>
                  Editing existing product: <strong className="font-mono">{editingSku}</strong>
                </span>
                <button
                  onClick={handleResetForm}
                  className="underline font-semibold hover:text-[#dcd3c9]"
                >
                  + Switch to New Product
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              <div className="lg:col-span-8">
                <CostingForm
                  formData={formData}
                  setFormData={setFormData}
                  categoryMaster={categoryMaster}
                  woodMaster={woodMaster}
                  addonsMaster={addonsMaster}
                  categoryWoodRules={categoryWoodRules}
                  onCategoryChange={handleCategoryChange}
                  onTrackUpload={handleTrackUpload}
                />
              </div>

              <div className="lg:col-span-4">
                <CostingSummary
                  formData={formData}
                  woodMaster={woodMaster}
                  addonsMaster={addonsMaster}
                  shippingPercent={shippingPercent}
                  minShippingCap={minShippingCap}
                  onSave={handleSaveProduct}
                  onReset={handleResetForm}
                  isClientView={clientViewMode}
                />
              </div>
            </div>
          </div>
        )}

        {/* VIEW 2: PRODUCT LIBRARY (ALL ROLES) */}
        {activeView === 'library' && (
          <div className="space-y-6">
            {/* Search & Live Sync Header */}
            <div className="bg-white p-5 rounded-lg border border-[#e1d8cd] shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="font-serif text-xl text-[#171512]">Product Library</h2>
                {!defaultHidePrices && lastSyncTime && (
                  <p className="text-[11px] text-[#746b61] mt-0.5">
                    Live Pricing Synced ({shippingPercent}% ship, min ₹{minShippingCap.toLocaleString()}): <span className="font-semibold">{lastSyncTime}</span>
                  </p>
                )}
              </div>

              <div className="w-full sm:w-80">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search SKU, product name, wood, seater..."
                  className="w-full px-3.5 py-2 text-sm border border-[#dcd3c9] rounded-md focus:outline-none focus:border-[#171512]"
                />
              </div>
            </div>

            {/* Category Accordions */}
            {Object.keys(groupedByCategory).length === 0 ? (
              <div className="bg-white p-12 rounded-lg border border-[#e1d8cd] text-center">
                <p className="text-sm text-[#746b61]">
                  No products found matching your search.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {Object.entries(groupedByCategory).map(([category, items]) => {
                  const isOpen = searchQuery.trim() !== '' ? true : Boolean(openCategories[category]);

                  return (
                    <div
                      key={category}
                      className="bg-white rounded-lg border border-[#e1d8cd] shadow-sm overflow-hidden"
                    >
                      {/* Accordion Toggle Header */}
                      <button
                        type="button"
                        onClick={() => toggleCategoryAccordion(category)}
                        className="w-full px-6 py-4 flex items-center justify-between bg-[#faf8f5] hover:bg-[#f4f1eb] transition text-left"
                      >
                        <div className="flex items-center gap-3">
                          <span className="font-serif text-base font-medium text-[#171512]">
                            {category}
                          </span>
                          <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#e8e1d7] text-[#5c5349]">
                            {items.length}
                          </span>
                        </div>
                        <span className="text-xs font-bold text-[#746b61]">
                          {isOpen ? '▲ Hide' : '▼ View'}
                        </span>
                      </button>

                      {/* Accordion Content Grid */}
                      {isOpen && (
                        <div className="p-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 border-t border-[#e1d8cd]">
                          {items.map((item) => {
                            const woodName =
                              woodMaster.find((w) => w.id === item.wood_type_id)?.name || 'Solid Wood';
                            const secWoodName = item.secondary_wood?.wood_type_id
                              ? woodMaster.find(
                                  (w) => String(w.id) === String(item.secondary_wood.wood_type_id)
                                )?.name || ''
                              : '';
                            const woodBadgeLabel =
                              secWoodName && secWoodName !== woodName
                                ? `${woodName} + ${secWoodName}`
                                : woodName;

                            const seaterNum = item.seater ? parseInt(item.seater, 10) : null;

                            const { exGstPrice, totalPrice } = calculateDynamicPrice(item);

                            const isCardPriceHidden = defaultHidePrices && !revealedPrices[item.sku];

                            // Build clean integer Inches & Ft+In strings by shape
                            const shape = item.dim_shape || 'rectangular';
                            const isRound = shape === 'round';
                            const isLiveEdge = shape === 'live-edge';
                            const prefix = isLiveEdge ? '~' : '';

                            const lIn = item.dim_length ? Math.round(item.dim_length) : null;
                            const wIn = item.dim_width ? Math.round(item.dim_width) : null;
                            const hIn = item.dim_height ? Math.round(item.dim_height) : null;
                            const hasDims = isRound ? Boolean(lIn || hIn) : Boolean(lIn || wIn || hIn);

                            const inchesParts = isRound
                              ? [
                                  lIn ? `${lIn}" Dia` : null,
                                  hIn ? `${hIn}"H` : null
                                ].filter(Boolean)
                              : [
                                  lIn ? `${prefix}${lIn}"L` : null,
                                  wIn ? `${prefix}${wIn}"W` : null,
                                  hIn ? `${hIn}"H` : null
                                ].filter(Boolean);

                            const ftInParts = isRound
                              ? [
                                  toFtInLabel(lIn, ' Dia'),
                                  toFtInLabel(hIn, 'H')
                                ].filter(Boolean)
                              : [
                                  toFtInLabel(lIn, `${prefix}L`),
                                  toFtInLabel(wIn, `${prefix}W`),
                                  toFtInLabel(hIn, 'H')
                                ].filter(Boolean);

                            return (
                              <div
                                key={item.sku}
                                className="border border-[#e1d8cd] rounded-lg overflow-hidden bg-white flex flex-col justify-between hover:shadow-md transition"
                              >
                                <div>
                                  {/* Full-Fit Product Image Box with Lazy Loading */}
                                  <div className="h-56 sm:h-60 w-full bg-[#faf8f5] border-b border-[#e1d8cd] p-3 flex items-center justify-center overflow-hidden">
                                    {item.image_base64 ? (
                                      <img
                                        src={item.image_base64}
                                        alt={item.name}
                                        loading="lazy"
                                        decoding="async"
                                        className="max-h-full max-w-full w-auto h-auto object-contain"
                                      />
                                    ) : (
                                      <span className="text-xs text-[#a3988c] uppercase tracking-widest">
                                        No Image
                                      </span>
                                    )}
                                  </div>

                                  {/* Card Body */}
                                  <div className="p-4">
                                    <div className="flex items-start justify-between gap-2 mb-2.5">
                                      <span className="text-[10px] font-mono font-bold px-2 py-0.5 bg-[#f4f1eb] text-[#5c5349] rounded">
                                        {item.sku}
                                      </span>

                                      <div className="flex items-start gap-1.5">
                                        {isCardPriceHidden ? (
                                          <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 bg-[#faf8f5] border border-[#dcd3c9] text-[#5c5349] rounded-full">
                                            Exquisite Craft
                                          </span>
                                        ) : (
                                          <div className="text-right leading-tight">
                                            <span className="block text-base font-extrabold text-[#171512] tabular-nums">
                                              ₹{totalPrice.toLocaleString()}
                                            </span>
                                            {exGstPrice > 0 && (
                                              <span className="block text-[10px] font-medium text-[#746b61] tabular-nums">
                                                Ex-GST: ₹{exGstPrice.toLocaleString()}
                                              </span>
                                            )}
                                          </div>
                                        )}

                                        {/* Per-product eye toggle when in Client View */}
                                        {defaultHidePrices && (
                                          <button
                                            type="button"
                                            onClick={() => toggleSingleProductPrice(item.sku)}
                                            title={isCardPriceHidden ? 'Show price for this item' : 'Hide price for this item'}
                                            className="p-1 text-[#746b61] hover:text-[#171512] rounded hover:bg-[#f4f1eb] transition"
                                          >
                                            {isCardPriceHidden ? (
                                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                                              </svg>
                                            ) : (
                                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                                              </svg>
                                            )}
                                          </button>
                                        )}
                                      </div>
                                    </div>

                                    <h3 className="font-semibold text-base text-[#171512] mb-2">
                                      {item.name}
                                    </h3>

                                    {/* Line 1: Bold Wood Badge + Optional Seater Badge */}
                                    <div className="mb-2 flex flex-wrap items-center gap-1.5">
                                      <span className="inline-flex items-center px-2.5 py-0.5 rounded bg-[#171512] text-white text-[11px] font-bold tracking-wide">
                                        {woodBadgeLabel}
                                      </span>
                                      {seaterNum > 0 && (
                                        <span className="inline-flex items-center px-2.5 py-0.5 rounded bg-[#f4f1eb] border border-[#dcd3c9] text-[#171512] text-[11px] font-bold tracking-wide">
                                          {seaterNum} Seater
                                        </span>
                                      )}
                                    </div>

                                    {/* Line 2: Compact Dual Dimensions (Inches + Ft/In) */}
                                    {hasDims && (
                                      <div className="text-[11px] text-[#5c5349] bg-[#faf8f5] border border-[#e1d8cd] rounded px-2.5 py-1.5 mb-2.5 leading-snug">
                                        <span className="font-semibold text-[#171512]">
                                          📏 {inchesParts.join(' × ')}
                                        </span>
                                        <span className="mx-1.5 text-[#a3988c]">•</span>
                                        <span className="text-[#746b61]">
                                          {ftInParts.join(' × ')}
                                        </span>
                                      </div>
                                    )}

                                    {item.notes && (
                                      <p className="text-xs text-[#4a433b] italic mb-2">
                                        &ldquo;{item.notes}&rdquo;
                                      </p>
                                    )}

                                    {item.inspiration && (
                                      <details className="mt-2 text-xs text-[#5c5349] bg-[#faf8f5] p-2.5 rounded border border-[#e1d8cd]">
                                        <summary className="cursor-pointer font-bold text-[#171512] select-none">
                                          Read Story
                                        </summary>
                                        <p className="mt-1.5 leading-relaxed">{item.inspiration}</p>
                                      </details>
                                    )}
                                  </div>
                                </div>

                                {/* Admin Action Footer */}
                                {isAdmin && (
                                  <div className="px-4 py-3 bg-[#faf8f5] border-t border-[#e1d8cd] flex items-center justify-between gap-2">
                                    <button
                                      type="button"
                                      onClick={() => handleEditProduct(item)}
                                      className="flex-1 py-1.5 text-xs font-bold uppercase tracking-wider bg-white border border-[#dcd3c9] rounded hover:bg-[#171512] hover:text-white transition"
                                    >
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDuplicateProduct(item)}
                                      className="flex-1 py-1.5 text-xs font-bold uppercase tracking-wider bg-white border border-[#dcd3c9] rounded hover:bg-[#171512] hover:text-white transition"
                                    >
                                      Duplicate
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteProduct(item.sku, item.image_base64)}
                                      className="px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-red-600 bg-white border border-[#dcd3c9] rounded hover:bg-red-50 transition"
                                    >
                                      Del
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* VIEW 3: ADMIN SETTINGS (ADMIN ONLY) */}
        {activeView === 'settings' && isAdmin && (
          <Settings
            categoryMaster={categoryMaster}
            woodMaster={woodMaster}
            addonsMaster={addonsMaster}
            categoryWoodRules={categoryWoodRules}
            productLibrary={productLibrary}
            shippingPercent={shippingPercent}
            minShippingCap={minShippingCap}
            onShippingConfigChange={handleShippingConfigChange}
            refreshData={fetchAllMasterData}
          />
        )}
      </main>
    </div>
  );
}