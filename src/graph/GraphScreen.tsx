import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Animated,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {AppIcon} from '../components/AppIcon';
import {formatDropStat} from '../components/DropList';
import {DisclosureChevron} from '../components/DisclosureChevron';
import {NodeActionMenu} from './NodeActionMenu';
import {useCatalystItems} from './catalystItems';
import {PickerGroupProgress, PickerModal} from '../components/PickerModal';
import {slotSummary} from '../data/slotSummary';
import {usedAspectSource} from '../data/aspectSources';
import {
  applyIngredientSelections,
  selectSlotAlternative,
  type IngredientSelections,
} from '../data/ingredientAlternativeSelection';
import {signalTarget, useSignalSurface} from '../analytics/signal';
import {recipeImagePath, useData} from '../data/DataContext';
import {formatIngredientQuantity} from '../data/ingredientQuantities';
import {displayIngredientName} from '../data/ingredientTags';
import {isDefaultDisabledRecipeCategory} from '../data/recipeCategories';
import {
  loadCollapsedRecipeCategories,
  persistCollapsedRecipeCategories,
  toggleCollapsedRecipeCategory,
} from '../data/recipeCategoryPreferences';
import {useRecipeStages} from '../data/RecipeStageContext';
import {
  isFluidContainerTransferRecipe,
  isRedundantFluidContainerRecipe,
} from '../data/recipeVisibility';
import {recipeDisplayTitle} from '../data/recipeTitles';
import {recipeNeedsLayoutPreviewUnavailableNotice} from '../data/recipePresentation';
import {
  claimAnonymousRecipeFavorites,
  cleanupInvalidPersonalRecipeFavorites,
  loadCommunityRecipeFavorites,
  loadPersonalRecipeFavorites,
  updateCommunityRecipeFavorite,
} from '../data/recipeFavorites';
import {reportRecipeRetentionOverride} from '../data/recipeRetentionReports';
import {useUser} from '../account/UserContext';
import {theme} from '../theme';
import {controlState} from '../ui/controlState';
import type {Recipe, RecipeRef} from '../types';
import {useUi, type Tab} from '../ui/UiContext';
import {
  attachedRootVisualX,
  byproductSupplyEdges,
  layoutTree,
  type LaidNode,
} from './layout';
import {layoutRadialTree} from './radialLayout';
import {
  PreferredSource,
  PreferredSources,
  loadPreferredSources,
  onPreferredSourcesEdited,
  persistPreferredSources,
} from './preferredSources';
import {preferredSourceTargets} from './preferencePropagation';
import {
  blockRecursiveExpansion,
  parentRecipeSource,
  recipeCount,
  releaseByproductFulfillments,
} from './treeEdits';
import {graphFitTransform} from './fitScale';
import {
  capturePanGestureOrigin,
  graphDisplayTransform,
  graphPinchZoomFactor,
  graphViewportPointFromClient,
  graphWheelZoomFactor,
  transformForPanGesture,
} from './panGesture';
import type {GraphTransform, PanGestureOrigin} from './panGesture';
import {recordRecipeHistory} from './recipeHistory';
import {useTreeSync} from '../sync/TreeSyncContext';
import {onSettingsApplied} from '../sync/settingsEvents';
import {useRecipeChoiceSync} from './recipeChoiceSync';
import {RecipeLoadTimeoutError, withRecipeLoadTimeout} from './recipeLoadTimeout';
import {
  loadManualRetentionOverrides,
  type ManualRetentionOverrides,
} from './manualRetentionOverrides';
import {planRecipePickerChoices} from './recipePickerPlan';
import {
  pickerRecipeStageCounts,
  visiblePickerEntries,
  type PickerEntry,
  type PickerState,
} from './recipePickerState';
import {
  materialInputSummary,
  recipeChildrenForDirection,
  usageGraphStart,
  type GraphDirection,
} from './direction';
import {
  clearGraphSession,
  loadGraphSession,
  persistGraphSession,
  serializeGraphSession,
} from './graphSession';
import {exportPortableTree, type PortableRecipeTree} from './portableTree';
import {pickPortableTreeFile, sharePortableTree} from './portableTreeTransfer';
import {createSharedTreeLink} from './sharedTreeRequests';
import {shareLink} from './shareLink';
import {TreeShareModal} from './TreeShareModal';
import {catalystOverride} from './resourceIdentity';
import {LostBranchesModal} from './LostBranchesModal';
import {TreeNotice, TreeNotices} from './TreeNotices';
import {TreeOpeningCard} from './TreeOpeningCard';
import type {BuiltTree, PreparedTree, TreeOpeningPack, TreeToOpen} from './treeOpening';
import {attachDrop, attachRecipe, matchRootToRecipe, type RecipeTreeContext} from './recipeExpansion';
import {
  choiceMatchesPreference,
  preferredSourceFromChoice,
  recipeRefKey,
  type RecipeSourceChoice,
  type SourceChoice,
} from './sourceChoice';
import {
  AutoExpandSummaryModal,
  type AutoExpandSummaryEntry,
} from './AutoExpandSummaryModal';
import {CompactItemNodeView} from './CompactItemNodeView';
import {ItemNodeView} from './ItemNodeView';
import {LowDetailNodeView} from './LowDetailNodeView';
import {SourceNodeView} from './SourceNodeView';
import type {NodeActionPointer} from './nodeActions';
import {noSelect, type NodeState} from './nodeStyles';
import type {RootNodeActionProps} from './RootNodeActions';
import {controlStyles, GraphControlButton} from './GraphControlButton';
import {GraphMinimap, MINIMAP_MAX_WIDTH} from './GraphMinimap';
import {GraphSettingsSheet, type GraphSettingOption} from './GraphSettingsSheet';
import {shouldShowMinimap, transformCenteredOn} from './minimap';
import {useGraphTotals} from './GraphTotalsContext';
import {autoExpandPreferredNodes} from './autoExpandTree';
import {
  copyRecipeExpansion,
  createDeferredRecipeSourceResolver,
  deferredRecipeExpansionNodes,
  duplicateRecipeExpansions,
  findRecipeExpansionOwner,
  orphanedRecipeExpansions,
  recipeExpansionFromSource,
  recipeExpansionIdentity,
} from './expansionOwnership';
import {isRecursiveItemNode, makeRoot} from './model';
import {treeFocus} from './treeFocus';
import {TreeMapView} from './TreeMapView';
import {TreeOverviewCanvas} from './TreeOverviewCanvas';
import {useGraphTransform} from './useGraphTransform';
import {ExpansionBudget} from './expansionBudget';
import type {DeferredRecipeExpansion, ItemTreeNode} from './model';
import {buildTreeTotalsCsv, downloadBlob, safeExportFilename} from './treeExports';
import {calculateTreeTotals, emptyTreeCalculation, requiredAmountFor} from './treeTotals';
import type {NodeByproductCoverage, TreeTotal} from './treeTotals';
import {
  GRAPH_VIEWPORT_OVERSCAN,
  visibleEdges,
  visibleGraphElements,
} from './viewportCulling';
import {indexedRecipeRefs} from './indexedRecipeRefs';
import {graphToggleKey, loadGraphToggle, saveGraphToggle} from './graphPreferences';
import {shouldShowNodeAmounts, shouldUseLowDetailGraph} from './renderDetail';
import {nodeContextMenuPlacement, type NodeContextAnchor} from './nodeContextMenu';
import {findTreeTotalTarget, type TreeTotalTargetKind} from './treeTotalTargets';

interface ExpansionOptions {
  /** One step of a run over the whole tree, which redraws it and picks the next steps itself. */
  partOfRun?: boolean;
  /** How far the remembered recipes below may unfold. */
  budget?: ExpansionBudget;
}

interface NodeMenuState {
  node: ItemTreeNode;
  anchor: NodeContextAnchor;
}

/** Distance from the canvas top to the controls bar; panels below it clear it by measurement. */
const CONTROLS_TOP_INSET = 10;
/**
 * Surfaces that can ask the graph for a recipe. The resources list opens the picker without
 * leaving itself, so an in-flight lookup started there must not be abandoned as though the user
 * had navigated away from the graph.
 */
const TABS_DRIVING_THE_PICKER: ReadonlySet<Tab> = new Set<Tab>(['graph', 'resources']);
const CANVAS_EDGE_INSET = 10;
const FIT_CONTROL_SIZE = Platform.OS === 'web' ? 40 : 44;
/** From this many nodes on, a tree no longer fits a screen in any way that can be read. */
const SUGGEST_MAP_FROM = 1000;
/** Beyond this many a tree no longer fits in an account, nor does it get any clearer. */
const MOST_REPEATED_RECIPES = 2000;
/** Close enough to read a recipe, and to see what is around it. */
const RECIPE_READING_SCALE = 0.8;
const MAX_RECIPE_PICKER_CHOICES = 40;
const RECIPE_PICKER_GROUP_PAGE = 40;
const GRAPH_EXPORT_PADDING = 48;
const GRAPH_EXPORT_PIXEL_RATIO = 3;
/** How long automatic expansion works on before it shows how far it is. */
const AUTO_EXPAND_REDRAW_MS = 250;
const FRAME_MS = 16;
/** How far a tree has to be zoomed in at least to read what was looked up in it. */
const READABLE_SCALE = 0.75;

function nextFrame(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, FRAME_MS));
}

function incompleteTreeText({lostBranches}: BuiltTree): string {
  return lostBranches.length === 1
    ? 'One branch of this tree could not be brought back.'
    : `${lostBranches.length.toLocaleString('en-US')} branches of this tree could not be brought back.`;
}

/**
 * One open tree. The app gives every request for a tree a screen of its own, so its root, start
 * recipe and direction never change while it is mounted.
 */
export function GraphScreen({
  treeId,
  buildId,
  rootKey: graphRootKey,
  recipeRef: graphRecipeRef,
  recipeSelections: graphRecipeSelections,
  direction: graphDirection,
  isActive = true,
  openTreeCount = 1,
  onClose,
  onOpenGuide,
  interfaceZoom = 1,
  contentZoom = 1,
  onContentZoomChange,
  onContentZoomComplete,
  showGraphControls,
  onToggleGraphControls,
  onSwipeSuppressChange,
  treeToShow = null,
  onTreeTaken,
  onImportTree,
  notice = null,
  onDismissNotice,
}: {
  /** Stable id of this open tree; every other tree open alongside it has its own instance. */
  treeId: number;
  buildId: string;
  rootKey: string;
  recipeRef: RecipeRef | null;
  /** The ingredients to start that recipe with, where it leaves a choice. */
  recipeSelections?: IngredientSelections;
  direction: GraphDirection;
  /** Whether this is the currently focused tree among possibly several open side by side. */
  isActive?: boolean;
  openTreeCount?: number;
  onClose: () => void;
  onOpenGuide?: () => void;
  interfaceZoom?: number;
  contentZoom?: number;
  onContentZoomChange?: (value: number) => void;
  onContentZoomComplete?: (value: number) => void;
  showGraphControls: boolean;
  onToggleGraphControls(): void;
  /** While true, the enclosing multi-tree pager must not swipe — a drag inside this tree is active. */
  onSwipeSuppressChange?: (suppressed: boolean) => void;
  /** A tree from a file or the account that this screen was opened for. */
  treeToShow?: PortableRecipeTree | null;
  /** The screen has `treeToShow` and will open it, so the app can let go of it. */
  onTreeTaken: () => void;
  onImportTree: (raw: string) => Promise<void>;
  /** Something the app has to say about trees, such as one that could not be opened. */
  notice?: string | null;
  onDismissNotice: () => void;
}) {
  const data = useData();
  const account = useUser();
  // Shared with the resources tab: one list, so marking a tool in either place shows in both.
  const {catalysts, isCatalyst, setCatalyst} = useCatalystItems(
    data.descriptor,
    buildId,
  );
  // Read while a branch is being built, which happens outside render.
  const catalystsRef = useRef(catalysts);
  catalystsRef.current = catalysts;
  const {
    hiddenStages: hiddenRecipeStages,
    toggleStage: toggleRecipeStage,
  } = useRecipeStages();
  const {
    openRecipeInGraph,
    openItem,
    tab,
    animateMobs,
    changeGraphDirection,
  } = useUi();
  const itemNameFor = useCallback(
    (key: string) => data.itemsByKey.get(key)?.n ?? key,
    [data.itemsByKey],
  );

  const [root] = useState<ItemTreeNode>(() => ({...makeRoot(graphRootKey), buildId}));
  /** Edits change the tree's nodes in place; this is what makes them show. */
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion(v => v + 1), []);
  /** The tree to bring back, until its recipes are here. Before that `root` stands alone. */
  const [opening, setOpening] = useState<TreeToOpen | null>(() => {
    if (treeToShow) return {kind: 'shared', tree: treeToShow};
    // A recipe chosen elsewhere starts a new tree.
    if (graphRecipeRef) return null;
    const saved = loadGraphSession(data.descriptor);
    const isThisTree =
      saved !== null &&
      (saved.buildId === undefined || saved.buildId === buildId) &&
      saved.rootKey === graphRootKey &&
      saved.direction === graphDirection;
    return isThisTree ? {kind: 'saved', tree: saved} : null;
  });
  /** What this pack no longer has of the tree that was opened. */
  const [incomplete, setIncomplete] = useState<BuiltTree | null>(null);
  const [showLostBranches, setShowLostBranches] = useState(false);
  const [picker, setPicker] = useState<PickerState | null>(null);
  const [pickerLookup, setPickerLookup] = useState<{
    requestId: number;
    title: string;
  } | null>(null);
  const pickerRef = useRef<PickerState | null>(null);
  pickerRef.current = picker;
  const [showRootActions, setShowRootActions] = useState(false);
  const [showTreeShare, setShowTreeShare] = useState(false);
  const [nodeMenu, setNodeMenu] = useState<NodeMenuState | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [mapSeen, setMapSeen] = useState(() => loadGraphToggle('mapSeen'));
  const [autoExpandSummary, setAutoExpandSummary] =
    useState<AutoExpandSummaryEntry[] | null>(null);
  useEffect(() => {
    if (tab !== 'graph') setShowRootActions(false);
  }, [tab]);
  const drivingThePicker = TABS_DRIVING_THE_PICKER.has(tab);
  useSignalSurface(
    drivingThePicker && picker
      ? `${tab}/source-picker`
      : drivingThePicker && pickerLookup
        ? `${tab}/source-lookup`
        : tab === 'graph' && nodeMenu
          ? 'graph/node-options'
          : tab === 'graph' && showMap
            ? 'graph/map'
            : tab,
    'modal',
    isActive &&
      (Boolean(drivingThePicker && (picker || pickerLookup)) ||
        (tab === 'graph' && (nodeMenu !== null || showMap))),
  );
  const pickerGroupLoadsRef = useRef(new Set<string>());
  const pickerRequestIdRef = useRef(0);
  const warnedUnsavedRef = useRef(false);
  const [compactMode, setCompactMode] = useState(() => loadGraphToggle('compact'));
  const [radialLayout, setRadialLayout] = useState(() => loadGraphToggle('radial'));
  // The controls wrap onto as many rows as the screen width forces, so the panels below them
  // cannot assume a fixed single-row height without ending up underneath the buttons.
  const [controlsHeight, setControlsHeight] = useState(0);
  const [showMoreControls, setShowMoreControls] = useState(false);
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null);
  const [lowDetailEnabled, setLowDetailEnabled] = useState(() => Platform.OS !== 'web' || loadGraphToggle('fastZoom'));
  const [useByproducts, setUseByproducts] = useState(() => loadGraphToggle('byproducts'));
  const [expandRecipesOnce, setExpandRecipesOnce] = useState(() => loadGraphToggle('unique'));
  const expandRecipesOnceRef = useRef(expandRecipesOnce);
  expandRecipesOnceRef.current = expandRecipesOnce;
  // Graph options chosen on another device arrive through account sync; show them at once.
  useEffect(
    () =>
      onSettingsApplied(keys => {
        if (keys.includes(graphToggleKey('compact'))) setCompactMode(loadGraphToggle('compact'));
        if (keys.includes(graphToggleKey('radial'))) setRadialLayout(loadGraphToggle('radial'));
        if (keys.includes(graphToggleKey('byproducts'))) {
          setUseByproducts(loadGraphToggle('byproducts'));
        }
        if (keys.includes(graphToggleKey('unique'))) {
          const synced = loadGraphToggle('unique');
          expandRecipesOnceRef.current = synced;
          setExpandRecipesOnce(synced);
        }
      }),
    [],
  );
  const pendingRecipeExpansionOwnersRef = useRef(new Map<string, ItemTreeNode>());
  const [exportingTree, setExportingTree] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const preferredSourceIsAvailable = useCallback(
    (itemKey: string, source: PreferredSource) => {
      const indexed = data.index[itemKey];
      if (!indexed) return false;
      if (source.t !== 'recipe') return true;
      const sourceKey = recipeRefKey(source.ref);
      return (indexed.p ?? []).some(ref => recipeRefKey(ref) === sourceKey);
    },
    [data.index],
  );
  const [preferredSources, setPreferredSources] =
    useState<PreferredSources>(() =>
      loadPreferredSources(data.descriptor, preferredSourceIsAvailable),
    );
  const preferredSourcesRef = useRef(preferredSources);
  preferredSourcesRef.current = preferredSources;
  useEffect(() => {
    // Also on becoming the active screen: another screen or account sync may have changed them.
    if (!isActive) return;
    const reload = () => {
      const loaded = loadPreferredSources(data.descriptor, preferredSourceIsAvailable);
      preferredSourcesRef.current = loaded;
      setPreferredSources(loaded);
    };
    reload();
    return onPreferredSourcesEdited(reload);
  }, [data.descriptor.publicationId, data.descriptor.slug, isActive, preferredSourceIsAvailable]);
  const applySyncedChoices = useCallback(
    (changes: ReadonlyArray<readonly [string, PreferredSource | null]>) => {
      const next = {...preferredSourcesRef.current};
      for (const [itemKey, source] of changes) {
        if (source) next[itemKey] = source;
        else delete next[itemKey];
      }
      preferredSourcesRef.current = next;
      persistPreferredSources(data.descriptor, next);
      setPreferredSources(next);
      console.info('Recipe choices from your account were applied.', {count: changes.length});
      // Keep the per-publication favorite (and its community count) on the same recipe.
      for (const [itemKey, source] of changes) {
        void updateCommunityRecipeFavorite(
          data.descriptor,
          itemKey,
          source?.t === 'recipe' ? source.ref : null,
        ).catch(error => {
          console.error('The shared recipe favorite could not be updated.', error);
        });
      }
    },
    [data.descriptor],
  );
  const {reportLocal: reportLocalChoice} = useRecipeChoiceSync({
    data,
    isActive,
    preferredSourcesRef,
    isAvailable: preferredSourceIsAvailable,
    applySynced: applySyncedChoices,
  });
  const [manualRetentionOverrides, setManualRetentionOverrides] =
    useState<ManualRetentionOverrides>(() => loadManualRetentionOverrides(data.descriptor));
  const manualRetentionOverridesRef = useRef(manualRetentionOverrides);
  manualRetentionOverridesRef.current = manualRetentionOverrides;
  useEffect(() => {
    const loaded = loadManualRetentionOverrides(data.descriptor);
    manualRetentionOverridesRef.current = loaded;
    setManualRetentionOverrides(loaded);
  }, [data.descriptor.publicationId, data.descriptor.slug]);
  const personalFavoriteSyncRequestRef = useRef(0);
  useEffect(() => {
    if (!account.user || /^local-[a-f0-9]{16}$/u.test(data.descriptor.slug)) return;
    const requestId = personalFavoriteSyncRequestRef.current + 1;
    personalFavoriteSyncRequestRef.current = requestId;
    void (async () => {
      try {
        const browserFavorites = Object.entries(preferredSourcesRef.current)
          .filter(
            (entry): entry is [string, Extract<PreferredSource, {t: 'recipe'}>] =>
              entry[1].t === 'recipe' && preferredSourceIsAvailable(entry[0], entry[1]),
          )
          .map(([itemKey, source]) => ({itemKey, recipeRef: source.ref}));
        await claimAnonymousRecipeFavorites(data.descriptor, browserFavorites);
        const storedFavorites = await loadPersonalRecipeFavorites(data.descriptor);
        const favorites = storedFavorites.filter(favorite =>
          preferredSourceIsAvailable(favorite.itemKey, {t: 'recipe', ref: favorite.recipeRef}),
        );
        const staleFavorites = storedFavorites.filter(favorite =>
          !preferredSourceIsAvailable(favorite.itemKey, {t: 'recipe', ref: favorite.recipeRef}),
        );
        if (staleFavorites.length > 0) {
          const removed = await cleanupInvalidPersonalRecipeFavorites(
            data.descriptor,
            staleFavorites,
          );
          if (removed !== staleFavorites.length) {
            console.warn('Some cross-pack favorites changed before graph cleanup completed.', {
              packSlug: data.descriptor.slug,
              publicationId: data.descriptor.publicationId,
              requested: staleFavorites.length,
              removed,
            });
          }
        }
        if (personalFavoriteSyncRequestRef.current !== requestId) return;
        const next: PreferredSources = {};
        for (const [itemKey, source] of Object.entries(preferredSourcesRef.current)) {
          if (source.t !== 'recipe' && preferredSourceIsAvailable(itemKey, source)) {
            next[itemKey] = source;
          }
        }
        for (const favorite of favorites) {
          const existing = preferredSourcesRef.current[favorite.itemKey];
          next[favorite.itemKey] =
            existing?.t === 'recipe' &&
            existing.ref[0] === favorite.recipeRef[0] &&
            existing.ref[1] === favorite.recipeRef[1]
              ? existing
              : {t: 'recipe', ref: favorite.recipeRef};
        }
        preferredSourcesRef.current = next;
        persistPreferredSources(data.descriptor, next);
        setPreferredSources(next);
      } catch (error) {
        console.error('Signed-in recipe favorites could not be synchronized.', error);
        setMessage('Signed-in favorites could not be synchronized.');
      }
    })();
    return () => {
      if (personalFavoriteSyncRequestRef.current === requestId) {
        personalFavoriteSyncRequestRef.current += 1;
      }
    };
  }, [account.revision, account.user, data.descriptor, preferredSourceIsAvailable]);
  const communityPreferredSourcesRef = useRef<PreferredSources>({});
  const communityAutoExpandRef = useRef(false);
  const communityFavoriteRequestRef = useRef(0);
  const [communityAutoExpand, setCommunityAutoExpand] = useState(false);
  const [communityAutoExpandLoading, setCommunityAutoExpandLoading] = useState(false);
  useEffect(() => {
    communityFavoriteRequestRef.current += 1;
    communityPreferredSourcesRef.current = {};
    communityAutoExpandRef.current = false;
    setCommunityAutoExpand(false);
    setCommunityAutoExpandLoading(false);
    setAutoExpandSummary(null);
  }, [data.descriptor.slug, data.descriptor.publicationId]);

  const viewportRef = useRef({w: 0, h: 0});
  const [viewportSize, setViewportSize] = useState({w: 0, h: 0});
  const nodeCountRef = useRef(0);
  const {
    transform,
    cullingTransform,
    transformRef,
    applyTransform,
    scheduleTransform,
    movingStyle,
    watchTransform,
  } = useGraphTransform(viewportRef, nodeCountRef);
  const [isPanning, setIsPanning] = useState(false);

  useEffect(() => {
    if (!isActive || tab !== 'graph') setIsPanning(false);
  }, [isActive, tab]);
  const displayTransform = graphDisplayTransform(
    transform,
    Platform.OS === 'web' && typeof window !== 'undefined' ? window.devicePixelRatio : 1,
  );
  const needsFitRef = useRef(true);
  const wrapRef = useRef<View>(null);
  const anchorRef = useRef<View>(null);

  const recipesFor = useCallback(
    (key: string, equivalentKeys?: readonly string[]): RecipeRef[] => {
      const all = indexedRecipeRefs(data.index, key, equivalentKeys, 'p').filter(
        r =>
          !data.metaCategories.has(r[0]) &&
          !isDefaultDisabledRecipeCategory(data.categories[r[0]]),
      );
      // Prefer real recipes; then smithing/trading; anvil repairs only as a last resort.
      const primary = all.filter(r => !data.secondaryCategories.has(r[0]));
      if (primary.length > 0) return primary;
      const nonRepair = all.filter(r => !data.repairCategories.has(r[0]));
      return nonRepair.length > 0 ? nonRepair : all;
    },
    [
      data.index,
      data.categories,
      data.metaCategories,
      data.secondaryCategories,
      data.repairCategories,
    ],
  );

  const usagesFor = useCallback(
    (key: string, equivalentKeys?: readonly string[]): RecipeRef[] => {
      const all = indexedRecipeRefs(data.index, key, equivalentKeys, 'u').filter(
        ref =>
          !data.metaCategories.has(ref[0]) &&
          !isDefaultDisabledRecipeCategory(data.categories[ref[0]]),
      );
      const primary = all.filter(ref => !data.secondaryCategories.has(ref[0]));
      if (primary.length > 0) return primary;
      const nonRepair = all.filter(ref => !data.repairCategories.has(ref[0]));
      return nonRepair.length > 0 ? nonRepair : all;
    },
    [
      data.index,
      data.categories,
      data.metaCategories,
      data.secondaryCategories,
      data.repairCategories,
    ],
  );

  const recipeRefsFor = useCallback(
    (
      key: string,
      direction: GraphDirection = graphDirection,
      equivalentKeys?: readonly string[],
    ): RecipeRef[] =>
      direction === 'outputs'
        ? usagesFor(key, equivalentKeys)
        : recipesFor(key, equivalentKeys),
    [graphDirection, recipesFor, usagesFor],
  );

  /** Direction-appropriate recipe choices, plus physical sources for ingredient trees. */
  const choicesFor = useCallback(
    (
      key: string,
      direction: GraphDirection = graphDirection,
      equivalentKeys?: readonly string[],
    ): SourceChoice[] => {
      const lookupKeys = [...new Set([key, ...(equivalentKeys ?? [])])];
      const recipes = recipeRefsFor(key, direction, equivalentKeys).map(
        ref => ({t: 'recipe', ref}) as SourceChoice,
      );
      if (direction === 'outputs') return recipes;
      const blockChoices = lookupKeys.flatMap(lookupKey => data.minedFrom.get(lookupKey) ?? []);
      const mobChoices = lookupKeys.flatMap(lookupKey => data.droppedByMobs.get(lookupKey) ?? []);
      return [
        ...recipes,
        ...blockChoices.map(
          ({blockKey, stat}) => ({t: 'block', blockKey, stat}) as SourceChoice,
        ),
        ...mobChoices.map(
          ({mob, stat}) => ({t: 'mob', mob, stat}) as SourceChoice,
        ),
      ];
    },
    [graphDirection, recipeRefsFor, data.minedFrom, data.droppedByMobs],
  );

  const preferredSourceFor = useCallback(
    (key: string, equivalentKeys?: readonly string[]): SourceChoice | null => {
      if (graphDirection === 'outputs') return null;
      const choiceForPreference = (preferred: PreferredSource | undefined): SourceChoice | null => {
        if (!preferred) return null;
        if (preferred.t === 'recipe') {
          const exists = indexedRecipeRefs(data.index, key, equivalentKeys, 'p').some(
            ref =>
              !data.metaCategories.has(ref[0]) &&
              !isDefaultDisabledRecipeCategory(data.categories[ref[0]]) &&
              ref[0] === preferred.ref[0] &&
              ref[1] === preferred.ref[1],
          );
          return exists
            ? {
                t: 'recipe',
                ref: preferred.ref,
                ...(preferred.allowFluidTransfer ? {allowFluidTransfer: true as const} : {}),
                ...(preferred.ingredientSelections
                  ? {ingredientSelections: {...preferred.ingredientSelections}}
                  : {}),
              }
            : null;
        }
        return choicesFor(key, graphDirection, equivalentKeys).find(choice =>
          choiceMatchesPreference(choice, preferred),
        ) ?? null;
      };

      const personalChoice = choiceForPreference(preferredSourcesRef.current[key]);
      if (personalChoice) return personalChoice;
      return communityAutoExpandRef.current
        ? choiceForPreference(communityPreferredSourcesRef.current[key])
        : null;
    },
    [graphDirection, choicesFor, data.index, data.categories, data.metaCategories],
  );

  const setPreferredSource = useCallback(
    (key: string, choice: SourceChoice | null) => {
      const next = {...preferredSourcesRef.current};
      if (choice) next[key] = preferredSourceFromChoice(choice);
      else delete next[key];
      preferredSourcesRef.current = next;
      persistPreferredSources(data.descriptor, next);
      setPreferredSources(next);
      reportLocalChoice(key, next[key] ?? null);
      const recipeRef = choice?.t === 'recipe' ? choice.ref : null;
      void updateCommunityRecipeFavorite(data.descriptor, key, recipeRef).catch(error => {
        console.error('The shared recipe favorite could not be updated.', error);
      });
    },
    [data.descriptor, reportLocalChoice],
  );

  /** Stop preferring a recipe that turned out to be one the graph never shows. */
  const forgetPreferredRecipe = useCallback(
    (itemKey: string, ref: RecipeRef) => {
      const stored = preferredSourcesRef.current[itemKey];
      if (stored?.t !== 'recipe') return;
      if (recipeRefKey(stored.ref) === recipeRefKey(ref)) setPreferredSource(itemKey, null);
    },
    [setPreferredSource],
  );

  const recipeTreeContext = useCallback(
    (): RecipeTreeContext => ({
      categories: data.categories,
      itemsByKey: data.itemsByKey,
      direction: graphDirection,
      catalysts: catalystsRef.current,
      retentionOverrides: manualRetentionOverridesRef.current,
    }),
    [data.categories, data.itemsByKey, graphDirection],
  );

  const reopenOrphanedRecipesRef = useRef<() => void>(() => {});
  const applyChoiceRef = useRef<
    ((node: ItemTreeNode, choice: SourceChoice, options?: ExpansionOptions) => void) | null
  >(null);

  const expandRecipe = useCallback(
    async (
      node: ItemTreeNode,
      expansion: DeferredRecipeExpansion,
      {partOfRun = false, budget}: ExpansionOptions = {},
    ): Promise<boolean> => {
      const {ref} = expansion;
      node.loading = true;
      if (!partOfRun) bump();
      try {
        const [recipe] = await withRecipeLoadTimeout(
          data.getRecipes([ref]),
          `Recipe ${ref.join(':')}`,
        );
        const refusal = attachRecipe(node, expansion, recipe, recipeTreeContext());
        if (refusal === 'hidden') forgetPreferredRecipe(node.key, ref);
        if (refusal) return false;
        if (partOfRun) return true;

        if (node.id === 'root') {
          recordRecipeHistory(data.descriptor, {
            itemKey: node.key,
            ref,
            title: node.source!.catTitle!,
            recipeId: recipe.id ?? null,
            openedAt: Date.now(),
            direction: graphDirection,
          });
        }
        // The budget learns the tree's width from each level as it lands, so a pack that
        // branches ten ways stops after two levels while a near-linear chain keeps going.
        const children = node.source!.inputs;
        budget?.record(children.length);
        for (const child of children) {
          if (child.cyclic) continue;
          if (budget && !budget.allowsDepth(child.ancestors.length)) continue;
          const preferred = preferredSourceFor(child.key, child.alternatives);
          if (preferred) applyChoiceRef.current?.(child, preferred, {budget});
        }
        return true;
      } catch (error) {
        console.error('The selected graph recipe could not be expanded.', error);
        if (error instanceof RecipeLoadTimeoutError) {
          setMessage(`${error.message} Tap the item to try again.`);
        }
        return false;
      } finally {
        node.loading = false;
        if (!partOfRun) bump();
      }
    },
    [bump, data, forgetPreferredRecipe, graphDirection, preferredSourceFor, recipeTreeContext],
  );

  /** Replace every eligible occurrence with the newly preferred source. */
  const applyPreferredSourceAcrossTree = useCallback(
    (target: ItemTreeNode, choice: SourceChoice, budget: ExpansionBudget) => {
      const matches = preferredSourceTargets(root, target);
      for (const match of matches) {
        if (match.source) releaseByproductFulfillments(root, match);
        match.source = undefined;
        match.collapsedSource = undefined;
        match.deferredRecipeExpansion = undefined;
      }
      for (const match of matches) applyChoiceRef.current?.(match, choice, {budget});
      reopenOrphanedRecipesRef.current();
    },
    [root],
  );

  const applyRecipeChoice = useCallback(
    async (
      node: ItemTreeNode,
      choice: DeferredRecipeExpansion,
      options: ExpansionOptions = {},
    ): Promise<boolean> => {
      const identity = recipeExpansionIdentity(node.key, graphDirection, choice);
      if (expandRecipesOnceRef.current) {
        const owner =
          findRecipeExpansionOwner(
            root,
            node.key,
            graphDirection,
            choice,
            node,
          ) ?? pendingRecipeExpansionOwnersRef.current.get(identity);
        if (owner && owner !== node) {
          node.source = undefined;
          node.collapsedSource = undefined;
          node.deferredRecipeExpansion = copyRecipeExpansion(choice);
          // Deferring a duplicate changes expansion ownership, not the user's
          // viewport intent. Preserve the current pan and zoom transform.
          if (!options.partOfRun) bump();
          return true;
        }
      }

      node.deferredRecipeExpansion = undefined;
      pendingRecipeExpansionOwnersRef.current.set(identity, node);
      try {
        const expanded = await expandRecipe(node, choice, options);
        if (!expanded) {
          console.error('The requested recipe expansion could not claim its graph position.', {
            nodeId: node.id,
            itemKey: node.key,
            recipeRef: choice.ref,
          });
        }
        return expanded;
      } finally {
        if (pendingRecipeExpansionOwnersRef.current.get(identity) === node) {
          pendingRecipeExpansionOwnersRef.current.delete(identity);
        }
      }
    },
    [bump, expandRecipe, graphDirection],
  );

  const applyChoice = useCallback(
    (node: ItemTreeNode, choice: SourceChoice, options: ExpansionOptions = {}) => {
      if (blockRecursiveExpansion(node, 'apply source choice')) return;
      if (choice.t === 'recipe') {
        void applyRecipeChoice(node, choice, options);
        return;
      }
      attachDrop(node, choice);
      if (!options.partOfRun) bump();
    },
    [applyRecipeChoice, bump],
  );
  applyChoiceRef.current = applyChoice;

  const pickerEntryFor = useCallback(
    (
      targetKey: string,
      choice: SourceChoice,
      recipe?: Recipe,
      direction: GraphDirection = graphDirection,
    ): PickerEntry => {
      const currentPreferred =
        direction === 'inputs' ? preferredSourcesRef.current[targetKey] : undefined;
      const favoritePrefix =
        currentPreferred && choiceMatchesPreference(choice, currentPreferred) ? '★ ' : '';
      if (choice.t === 'recipe') {
        const presentedRecipe = recipe
          ? applyIngredientSelections(recipe, choice.ingredientSelections)
          : recipe;
        const [categoryIndex, recipeIndex] = choice.ref;
        const category = data.categories[categoryIndex];
        if (!category) {
          console.error('A recipe-source picker option references a missing category.', {
            itemKey: targetKey,
            categoryIndex,
            recipeIndex,
          });
        }
        const title =
          presentedRecipe && category
            ? recipeDisplayTitle(category.title, presentedRecipe)
            : category?.title;
        return {
          choice,
          recipe: presentedRecipe,
          option: {
            label: `${favoritePrefix}${title ?? `category ${categoryIndex}`}`,
            groupKey: category?.id ?? `recipe-category:${categoryIndex}`,
            groupLabel: category?.title ?? `Recipe category ${categoryIndex}`,
            sublabel:
              [
                presentedRecipe?.id,
                presentedRecipe?.stage
                  ? `Requires stage ${presentedRecipe.stage}`
                  : undefined,
                presentedRecipe && recipeNeedsLayoutPreviewUnavailableNotice(presentedRecipe)
                  ? 'JEI layout preview unavailable'
                  : undefined,
              ]
                .filter((value): value is string => !!value)
                .join(' · ') || undefined,
            imageUri:
              presentedRecipe?.img && category
                ? data.imageUrl(recipeImagePath(category.dir, presentedRecipe.img))
                : undefined,
            imageBackgroundUri:
              presentedRecipe?.bg && category
                ? data.imageUrl(recipeImagePath(category.dir, presentedRecipe.bg))
                : undefined,
            imageW: presentedRecipe?.w,
            imageH: presentedRecipe?.h,
            structure: presentedRecipe?.structure,
            inputs:
              recipe && direction === 'inputs'
                ? materialInputSummary(recipe).map(input => {
                    const selectedEntry = Object.entries(
                      choice.ingredientSelections ?? {},
                    ).find(([selectionKey]) =>
                      input.alternatives.includes(selectionKey),
                    );
                    const selected = selectedEntry?.[1];
                    return selected
                      ? selectSlotAlternative(
                          {...input, selectionKey: selectedEntry[0]},
                          selected,
                        )
                      : input;
                  })
                : undefined,
            outputs: presentedRecipe
              ? slotSummary(presentedRecipe.out)
              : undefined,
            machineKey: category?.catalysts[0],
            machineLabel: category?.catalysts[0]
              ? itemNameFor(category.catalysts[0])
              : undefined,
          },
        };
      }
      if (choice.t === 'block') {
        return {
          choice,
          option: {
            label: `${favoritePrefix}Mining · ${itemNameFor(choice.blockKey)}`,
            groupKey: 'physical:mining',
            groupLabel: 'Mining',
            sublabel: formatDropStat(choice.stat),
          },
        };
      }
      return {
        choice,
        option: {
          label: `${favoritePrefix}Mob drop · ${choice.mob.n}`,
          groupKey: 'physical:mob-drops',
          groupLabel: 'Mob drops',
          sublabel: formatDropStat(choice.stat),
        },
      };
    },
    [data, graphDirection],
  );

  const openPicker = useCallback(
    async (
      target: ItemTreeNode,
      byproductCoverage?: NodeByproductCoverage,
      direction: GraphDirection = graphDirection,
      everywhere = false,
    ) => {
      if (blockRecursiveExpansion(target, 'open source picker')) return;
      const requestId = ++pickerRequestIdRef.current;
      const itemName = itemNameFor(target.key);
      const lookupTitle =
        direction === 'outputs' ? `Find uses for ${itemName}` : `Find recipes for ${itemName}`;
      setPickerLookup({requestId, title: lookupTitle});
      try {
        const currentPreferred =
          direction === 'inputs' ? preferredSourcesRef.current[target.key] : undefined;
        const allChoices = choicesFor(target.key, direction, target.alternatives);
        const physicalChoices = allChoices.filter(choice => choice.t !== 'recipe');
        const recipeChoices = allChoices.filter(
          (choice): choice is RecipeSourceChoice => choice.t === 'recipe',
        );
        const plan = planRecipePickerChoices(
          recipeChoices,
          data.categories,
          MAX_RECIPE_PICKER_CHOICES,
        );
        const recipesByRef = new Map<string, Awaited<ReturnType<typeof data.getRecipes>>[number]>();
        const standardRecipeChoices: RecipeSourceChoice[] = [];
        const fluidTransferChoices: RecipeSourceChoice[] = [];
        const loadedRefKeys = new Set<string>();
        let identifiedFluidTransferCount = 0;
        let excludedRedundantContainerCount = 0;
        const initialRecipes = await withRecipeLoadTimeout(
          data.getRecipes(plan.initialChoices.map(choice => choice.ref)),
          `Recipes for ${itemName}`,
        );
        plan.initialChoices.forEach((choice, index) => {
          const recipe = initialRecipes[index];
          const refKey = recipeRefKey(choice.ref);
          recipesByRef.set(refKey, recipe);
          loadedRefKeys.add(refKey);
          if (isRedundantFluidContainerRecipe(recipe, data.itemsByKey)) {
            excludedRedundantContainerCount += 1;
            return;
          }
          if (
            isFluidContainerTransferRecipe(
              recipe,
              data.itemsByKey,
              data.categories[choice.ref[0]],
            )
          ) {
            identifiedFluidTransferCount += 1;
            fluidTransferChoices.push({...choice, allowFluidTransfer: true});
          } else {
            standardRecipeChoices.push(choice);
          }
        });

        // Preserve a saved source even when it is a later variant in a staged group.
        if (currentPreferred?.t === 'recipe') {
          const preferredChoice = recipeChoices.find(choice =>
            choiceMatchesPreference(choice, currentPreferred),
          );
          if (preferredChoice && !recipesByRef.has(recipeRefKey(preferredChoice.ref))) {
            const [recipe] = await data.getRecipes([preferredChoice.ref]);
            const preferredRefKey = recipeRefKey(preferredChoice.ref);
            recipesByRef.set(preferredRefKey, recipe);
            loadedRefKeys.add(preferredRefKey);
            if (isRedundantFluidContainerRecipe(recipe, data.itemsByKey)) {
              excludedRedundantContainerCount += 1;
            } else if (
              isFluidContainerTransferRecipe(
                recipe,
                data.itemsByKey,
                data.categories[preferredChoice.ref[0]],
              )
            ) {
              identifiedFluidTransferCount += 1;
              const explicitChoice = {...preferredChoice, allowFluidTransfer: true as const};
              fluidTransferChoices.push(explicitChoice);
            } else {
              standardRecipeChoices.push(preferredChoice);
            }
          }
        }

        if (excludedRedundantContainerCount > 0) {
          console.info('Redundant fluid-container recipes were excluded from the source picker.', {
            itemKey: target.key,
            excludedRecipes: excludedRedundantContainerCount,
          });
        }

        const remainingRecipeChoices: Record<string, RecipeSourceChoice[]> = {};
        const recipeGroupProgress: Record<string, PickerGroupProgress> = {};
        for (const group of plan.groups) {
          const remaining = group.choices.filter(
            choice => !loadedRefKeys.has(recipeRefKey(choice.ref)),
          );
          remainingRecipeChoices[group.groupKey] = remaining;
          recipeGroupProgress[group.groupKey] = {
            loaded: group.choices.length - remaining.length,
            total: group.choices.length,
          };
        }

        const withCurrentPreference = (
          choice: RecipeSourceChoice,
        ): RecipeSourceChoice =>
          currentPreferred?.t === 'recipe' &&
          choiceMatchesPreference(choice, currentPreferred)
            ? {
                ...choice,
                ...(currentPreferred.allowFluidTransfer
                  ? {allowFluidTransfer: true as const}
                  : {}),
                ...(currentPreferred.ingredientSelections
                  ? {
                      ingredientSelections: {
                        ...currentPreferred.ingredientSelections,
                      },
                    }
                  : {}),
              }
            : choice;
        if (requestId !== pickerRequestIdRef.current) {
          console.info('A stale recipe-source picker request was discarded.', {
            itemKey: target.key,
            requestId,
            currentRequestId: pickerRequestIdRef.current,
          });
          return;
        }
        setPicker({
          requestId,
          direction,
          title:
            direction === 'outputs'
              ? `Use ${itemName} to produce`
              : `Obtain ${itemName}`,
          standardEntries: [
            ...physicalChoices.map(choice =>
              pickerEntryFor(target.key, choice, undefined, direction),
            ),
            ...standardRecipeChoices.map(choice =>
              pickerEntryFor(
                target.key,
                withCurrentPreference(choice),
                recipesByRef.get(recipeRefKey(choice.ref)),
                direction,
              ),
            ),
          ],
          fluidTransferEntries: fluidTransferChoices.map(choice =>
            pickerEntryFor(
              target.key,
              withCurrentPreference(choice),
              recipesByRef.get(recipeRefKey(choice.ref)),
              direction,
            ),
          ),
          showFluidTransfers: false,
          identifiedFluidTransferCount,
          remainingRecipeChoices,
          recipeGroupProgress,
          target,
          byproductCoverage,
          rememberSource: direction === 'inputs',
          everywhere,
          productionPlan:
            target.id === 'root' && direction === 'inputs'
              ? target.productionPlan ?? {
                  amount: Math.max(1, target.amount ?? 1),
                  windowSeconds: 1,
                }
              : undefined,
          collapsedGroupKeys: loadCollapsedRecipeCategories(),
        });
      } finally {
        setPickerLookup(current =>
          current?.requestId === requestId ? null : current,
        );
      }
    },
    [data, choicesFor, graphDirection, pickerEntryFor],
  );

  const loadPickerRecipeGroup = useCallback(
    async (groupKey: string) => {
      const snapshot = pickerRef.current;
      const remaining = snapshot?.remainingRecipeChoices[groupKey] ?? [];
      if (!snapshot || remaining.length === 0 || pickerGroupLoadsRef.current.has(groupKey)) {
        return;
      }
      const batch = remaining.slice(0, RECIPE_PICKER_GROUP_PAGE);
      pickerGroupLoadsRef.current.add(groupKey);
      setPicker(current => {
        if (!current || current.requestId !== snapshot.requestId) return current;
        return {
          ...current,
          recipeGroupProgress: {
            ...current.recipeGroupProgress,
            [groupKey]: {...current.recipeGroupProgress[groupKey], loading: true},
          },
        };
      });
      try {
        const recipes = await data.getRecipes(batch.map(choice => choice.ref));
        const standardEntries: PickerEntry[] = [];
        const fluidTransferEntries: PickerEntry[] = [];
        let identifiedFluidTransferCount = 0;
        let excludedRedundantContainerCount = 0;
        batch.forEach((choice, index) => {
          const recipe = recipes[index];
          if (isRedundantFluidContainerRecipe(recipe, data.itemsByKey)) {
            excludedRedundantContainerCount += 1;
            return;
          }
          if (
            isFluidContainerTransferRecipe(
              recipe,
              data.itemsByKey,
              data.categories[choice.ref[0]],
            )
          ) {
            identifiedFluidTransferCount += 1;
            const explicitChoice = {...choice, allowFluidTransfer: true as const};
            fluidTransferEntries.push(
              pickerEntryFor(
                snapshot.target.key,
                explicitChoice,
                recipe,
                snapshot.direction,
              ),
            );
          } else {
            standardEntries.push(
              pickerEntryFor(
                snapshot.target.key,
                choice,
                recipe,
                snapshot.direction,
              ),
            );
          }
        });
        if (excludedRedundantContainerCount > 0) {
          console.info('Redundant fluid-container recipes were excluded from a picker page.', {
            itemKey: snapshot.target.key,
            groupKey,
            excludedRecipes: excludedRedundantContainerCount,
          });
        }
        setPicker(current => {
          if (!current || current.requestId !== snapshot.requestId) return current;
          const currentRemaining = current.remainingRecipeChoices[groupKey] ?? [];
          const loadedKeys = new Set(batch.map(choice => recipeRefKey(choice.ref)));
          const nextRemaining = currentRemaining.filter(
            choice => !loadedKeys.has(recipeRefKey(choice.ref)),
          );
          const progress = current.recipeGroupProgress[groupKey];
          return {
            ...current,
            standardEntries: [...current.standardEntries, ...standardEntries],
            fluidTransferEntries: [
              ...current.fluidTransferEntries,
              ...fluidTransferEntries,
            ],
            identifiedFluidTransferCount:
              current.identifiedFluidTransferCount + identifiedFluidTransferCount,
            remainingRecipeChoices: {
              ...current.remainingRecipeChoices,
              [groupKey]: nextRemaining,
            },
            recipeGroupProgress: {
              ...current.recipeGroupProgress,
              [groupKey]: {
                loaded: (progress?.loaded ?? 0) + batch.length,
                total: progress?.total ?? batch.length,
                loading: false,
              },
            },
          };
        });
      } catch (error) {
        console.error('Additional recipe-source variants could not be loaded.', {
          itemKey: snapshot.target.key,
          groupKey,
          requestedRecipes: batch.length,
          error,
        });
        setPicker(current => {
          if (!current || current.requestId !== snapshot.requestId) return current;
          return {
            ...current,
            recipeGroupProgress: {
              ...current.recipeGroupProgress,
              [groupKey]: {
                ...current.recipeGroupProgress[groupKey],
                loading: false,
              },
            },
          };
        });
      } finally {
        pickerGroupLoadsRef.current.delete(groupKey);
      }
    },
    [data, pickerEntryFor],
  );

  const togglePickerGroup = useCallback(
    (groupKey: string) => {
      setPicker(current => {
        if (!current) return current;
        const nextCollapsed = toggleCollapsedRecipeCategory(
          current.collapsedGroupKeys,
          groupKey,
        );
        if (data.categories.some(category => category.id === groupKey)) {
          const categoryIds = new Set(data.categories.map(category => category.id));
          persistCollapsedRecipeCategories(
            new Set([...nextCollapsed].filter(id => categoryIds.has(id))),
          );
        }
        return {...current, collapsedGroupKeys: nextCollapsed};
      });
    },
    [data.categories],
  );

  const reportPickerFailure = useCallback((error: unknown) => {
    console.error('The recipe-source picker could not be opened.', error);
    setMessage(
      error instanceof RecipeLoadTimeoutError
        ? `${error.message} Tap the item to try again.`
        : 'Recipes for that item could not be loaded.',
    );
  }, []);
  const openPickerWithErrorHandling = useCallback(
    (
      node: ItemTreeNode,
      byproductCoverage?: NodeByproductCoverage,
      direction: GraphDirection = graphDirection,
    ) => {
      void openPicker(node, byproductCoverage, direction).catch(reportPickerFailure);
    },
    [graphDirection, openPicker, reportPickerFailure],
  );

  /**
   * Auto expand pauses on a node with no remembered recipe and asks. The picker reports its
   * outcome through this, so the run continues on a choice and stops when the prompt is dismissed
   * -- the alternative being a prompt for every remaining node with no way out of them.
   */
  const sourcePromptRef = useRef<((chosen: boolean) => void) | null>(null);
  const pickerSelectionMadeRef = useRef(false);
  const settleSourcePrompt = useCallback((chosen: boolean) => {
    const resolve = sourcePromptRef.current;
    sourcePromptRef.current = null;
    resolve?.(chosen);
  }, []);
  useEffect(() => {
    if (picker || !sourcePromptRef.current) return;
    const chosen = pickerSelectionMadeRef.current;
    pickerSelectionMadeRef.current = false;
    settleSourcePrompt(chosen);
  }, [picker, settleSourcePrompt]);
  const requestSourceChoice = useCallback(
    (node: ItemTreeNode) =>
      new Promise<boolean>(resolve => {
        // A prompt already waiting means the previous one never settled; treat it as dismissed
        // rather than leaving two runs waiting on the same picker.
        settleSourcePrompt(false);
        pickerSelectionMadeRef.current = false;
        sourcePromptRef.current = resolve;
        openPickerWithErrorHandling(node);
      }),
    [openPickerWithErrorHandling, settleSourcePrompt],
  );

  const cancelPickerLookup = useCallback(() => {
    pickerRequestIdRef.current += 1;
    setPickerLookup(null);
  }, []);

  useEffect(() => {
    if (!TABS_DRIVING_THE_PICKER.has(tab) && pickerLookup) cancelPickerLookup();
  }, [cancelPickerLookup, pickerLookup, tab]);

  const updateRootRequestedAmount = useCallback(
    (requestedAmount: number) => {
      if (!Number.isFinite(requestedAmount)) return;
      const amount = Math.min(1_000_000_000_000, Math.max(1, Math.floor(requestedAmount)));
      root.productionPlan = {
        ...root.productionPlan,
        amount,
        // Legacy saved graphs require this field. Parallel suggestions now target one cycle.
        windowSeconds: root.productionPlan?.windowSeconds ?? 1,
      };
      bump();
    },
    [bump, root],
  );

  const openRootPicker = useCallback(
    (direction: GraphDirection) => {
      setShowRootActions(false);
      openPickerWithErrorHandling(root, undefined, direction);
    },
    [openPickerWithErrorHandling, root],
  );

  const applyOnlyChoice = useCallback(
    async (node: ItemTreeNode, choice: SourceChoice, budget: ExpansionBudget) => {
      if (graphDirection === 'outputs') {
        applyChoice(node, choice, {budget});
        return;
      }
      if (choice.t === 'recipe') {
        const [recipe] = await data.getRecipes([choice.ref]);
        if (
          isRedundantFluidContainerRecipe(recipe, data.itemsByKey) ||
          isFluidContainerTransferRecipe(
            recipe,
            data.itemsByKey,
            data.categories[choice.ref[0]],
          ) ||
          (recipe.stage && hiddenRecipeStages.has(recipe.stage))
        ) {
          await openPicker(node);
          return;
        }
      }
      setPreferredSource(node.key, choice);
      applyPreferredSourceAcrossTree(node, choice, budget);
    },
    [
      applyChoice,
      applyPreferredSourceAcrossTree,
      data,
      graphDirection,
      hiddenRecipeStages,
      openPicker,
      setPreferredSource,
    ],
  );

  /**
   * Expanding a node follows its remembered recipes downward, and that cascade was unbounded:
   * one tap on a node deep in a pack like GT New Horizons could unfold thousands of nodes at
   * once. Every user-initiated expansion now gets its own budget, measured from that node.
   */
  const budgetFor = useCallback(
    (node: ItemTreeNode) => new ExpansionBudget(undefined, node.ancestors.length),
    [],
  );

  // An edit may take away the branch where a recipe was open for several places. The first of
  // those that are left takes it over.
  reopenOrphanedRecipesRef.current = () => {
    for (const {node, expansion} of orphanedRecipeExpansions(root, graphDirection)) {
      void applyRecipeChoice(node, expansion, {budget: budgetFor(node)});
    }
  };

  const applyOnlyChoiceWithErrorHandling = useCallback(
    (node: ItemTreeNode, choice: SourceChoice) => {
      void applyOnlyChoice(node, choice, budgetFor(node)).catch(error => {
        console.error('The only recipe source could not be classified and applied.', error);
      });
    },
    [applyOnlyChoice, budgetFor],
  );

  const transferDeferredRecipeExpansion = useCallback(
    async (node: ItemTreeNode, expansion: DeferredRecipeExpansion) => {
      const owner = findRecipeExpansionOwner(
        root,
        node.key,
        graphDirection,
        expansion,
        node,
      );
      if (!owner) {
        console.error('A deferred recipe node has no expanded owner; expanding it directly.', {
          nodeId: node.id,
          itemKey: node.key,
          recipeRef: expansion.ref,
        });
        node.deferredRecipeExpansion = undefined;
        await applyRecipeChoice(node, expansion, {budget: budgetFor(node)});
        return;
      }
      const ownerExpansion = recipeExpansionFromSource(owner.source ?? owner.collapsedSource);
      if (!ownerExpansion) {
        console.error('The expanded recipe owner has no transferable recipe metadata.', {
          ownerNodeId: owner.id,
          targetNodeId: node.id,
        });
        return;
      }

      releaseByproductFulfillments(root, owner);
      owner.source = undefined;
      owner.collapsedSource = undefined;
      owner.deferredRecipeExpansion = ownerExpansion;
      node.deferredRecipeExpansion = undefined;
      // Moving the visible occurrence of a recipe must not behave like Fit.
      bump();

      const expanded = await applyRecipeChoice(node, expansion, {budget: budgetFor(node)});
      if (expanded && node.source) return;

      console.error('Recipe expansion ownership transfer failed; restoring the previous owner.', {
        ownerNodeId: owner.id,
        targetNodeId: node.id,
        recipeRef: expansion.ref,
      });
      node.deferredRecipeExpansion = expansion;
      owner.deferredRecipeExpansion = undefined;
      const restored = await applyRecipeChoice(owner, ownerExpansion, {
        budget: budgetFor(owner),
      });
      if (!restored || !owner.source) {
        console.error('The previous recipe expansion owner could not be restored.', {
          ownerNodeId: owner.id,
          recipeRef: ownerExpansion.ref,
        });
      }
    },
    [
      applyRecipeChoice,
      budgetFor,
      bump,
      graphDirection,
    ],
  );

  /**
   * Expanding or collapsing a node re-lays out the whole tree, and the canvas transform is
   * unchanged, so every other node slides to a new position underneath the user. Pinning the
   * node they touched keeps the tree still around the one thing they were looking at.
   */
  const anchorNodeRef = useRef<{id: string; screenX: number; screenY: number} | null>(null);
  const pinNodePosition = useCallback((node: ItemTreeNode) => {
    const laid = graphRef.current.nodes.find(candidate => candidate.item.id === node.id);
    if (!laid) {
      anchorNodeRef.current = null;
      return;
    }
    const {x, y, scale} = transformRef.current;
    anchorNodeRef.current = {
      id: node.id,
      screenX: x + (laid.x + laid.w / 2) * scale,
      screenY: y + (laid.y + laid.h / 2) * scale,
    };
  }, []);

  /** Opens a folded branch again, and says whether it could. */
  const unfold = useCallback(
    (node: ItemTreeNode): boolean => {
      const folded = node.collapsedSource;
      if (!folded) return false;
      node.collapsedSource = undefined;
      const expansion = recipeExpansionFromSource(folded);
      // Unique mode may have handed this recipe to another occurrence while it was folded, and
      // restoring it here would leave the same recipe expanded twice.
      const takenOver =
        expandRecipesOnceRef.current &&
        expansion !== null &&
        findRecipeExpansionOwner(root, node.key, graphDirection, expansion, node) !== null;
      if (takenOver) return false;
      node.source = folded;
      return true;
    },
    [graphDirection, root],
  );

  const onItemTap = useCallback(
    (node: ItemTreeNode) => {
      pinNodePosition(node);
      if (node.loading) return;
      if (blockRecursiveExpansion(node, 'tap graph node')) return;
      if (node.deferredRecipeExpansion) {
        void transferDeferredRecipeExpansion(node, node.deferredRecipeExpansion);
        return;
      }
      if (node.source) {
        // A fold changes visibility, not ownership, byproduct supply, or the calculation.
        node.collapsedSource = node.source;
        node.source = undefined;
        bump();
        return;
      }
      if (unfold(node)) {
        bump();
        return;
      }
      const choices = choicesFor(node.key, graphDirection, node.alternatives);
      if (choices.length === 0) {
        const itemName = itemNameFor(node.key);
        setMessage(
          graphDirection === 'outputs'
            ? `Nothing in this pack uses ${itemName}.`
            : `${itemName} has no recipe in this pack; it has to be gathered.`,
        );
        return;
      }
      const preferred = preferredSourceFor(node.key, node.alternatives);
      if (preferred) {
        applyChoice(node, preferred, {budget: budgetFor(node)});
      } else if (choices.length === 1) {
        applyOnlyChoiceWithErrorHandling(node, choices[0]);
      } else {
        openPickerWithErrorHandling(node);
      }
    },
    [
      bump,
      applyChoice,
      budgetFor,
      itemNameFor,
      pinNodePosition,
      openPickerWithErrorHandling,
      choicesFor,
      preferredSourceFor,
      applyOnlyChoiceWithErrorHandling,
      transferDeferredRecipeExpansion,
      graphDirection,
      unfold,
    ],
  );

  const collapseNodeRecipe = useCallback(
    (node: ItemTreeNode) => {
      if (node.source) {
        onItemTap(node);
      } else if (node.deferredRecipeExpansion) {
        node.deferredRecipeExpansion = undefined;
        bump();
      }
      setNodeMenu(null);
    },
    [bump, onItemTap],
  );

  /**
   * Discards the tree outright rather than collapsing it back to a bare root: a lone root node
   * left sitting on the canvas is not a cleared workspace, and re-expanding it was one tap away
   * from everything the user just asked to be rid of. Three things have to go together or the
   * tree comes back -- the open tree itself, the saved session that would restore it on the next
   * launch, and the root's remembered base recipe, which is also what reopening that item would
   * silently re-expand. Descendants keep their remembered sources; those are a per-item
   * preference, not part of this workspace.
   */
  const clearAllExpansions = useCallback(() => {
    if (preferredSourcesRef.current[graphRootKey]) {
      // Local-only removal: forgetting the root here is part of clearing this tree, not the user
      // un-favoriting the recipe everywhere (that's unsetNodeRecipe, which also syncs it).
      const next = {...preferredSourcesRef.current};
      delete next[graphRootKey];
      preferredSourcesRef.current = next;
      persistPreferredSources(data.descriptor, next);
      setPreferredSources(next);
    }
    if (openTreeCount === 1) clearGraphSession(data.descriptor, buildId);
    onClose();
  }, [buildId, data.descriptor, graphRootKey, onClose, openTreeCount]);

  /** Takes the recipe away from these places, and forgets it for the items they ask for. */
  const unsetRecipes = useCallback(
    (nodes: readonly ItemTreeNode[]) => {
      const next = {...preferredSourcesRef.current};
      const keys = new Set(nodes.flatMap(node => [node.key, ...(node.alternatives ?? [])]));
      for (const key of keys) delete next[key];
      preferredSourcesRef.current = next;
      persistPreferredSources(data.descriptor, next);
      setPreferredSources(next);
      for (const key of keys) {
        void updateCommunityRecipeFavorite(data.descriptor, key, null).catch(error => {
          console.error('The cleared recipe favorite could not be synchronized.', {key, error});
        });
      }
      for (const node of nodes) {
        releaseByproductFulfillments(root, node);
        node.source = undefined;
        node.collapsedSource = undefined;
        node.deferredRecipeExpansion = undefined;
      }
      reopenOrphanedRecipesRef.current();
      bump();
      setNodeMenu(null);
    },
    [bump, data.descriptor, root],
  );
  const unsetNodeRecipe = useCallback(
    (node: ItemTreeNode) => unsetRecipes([node]),
    [unsetRecipes],
  );

  const selectNodeAlternative = useCallback(
    (node: ItemTreeNode, selectedKey: string) => {
      if (!node.alternatives?.includes(selectedKey)) {
        console.error('A graph ingredient alternative was not present in its logical slot.', {
          nodeId: node.id,
          selectedKey,
          alternatives: node.alternatives,
        });
        return;
      }
      if (selectedKey === node.key) {
        // Already so: starting the branch over would only throw its recipes away.
        setNodeMenu(null);
        return;
      }
      releaseByproductFulfillments(root, node);
      node.source = undefined;
      node.collapsedSource = undefined;
      node.deferredRecipeExpansion = undefined;
      const parent = parentRecipeSource(root, node);
      const selectionKey = node.selectionKey ?? node.alternatives[0];
      if (parent?.kind === 'recipe' && parent.direction !== 'outputs' && parent.recipe) {
        const selections = {
          ...parent.ingredientSelections,
          [selectionKey]: selectedKey,
        };
        parent.ingredientSelections = selections;
        parent.recipe = applyIngredientSelections(parent.recipe, selections);
        if (parent === (root.source ?? root.collapsedSource)) matchRootToRecipe(root, parent.recipe);
      }
      node.key = selectedKey;
      const spec = parent?.recipe
        ? recipeChildrenForDirection(parent.recipe, graphDirection).find(input => input.key === selectedKey)
        : undefined;
      const override = catalystOverride(catalystsRef.current, node);
      node.nonConsumed = override ?? spec?.nonConsumed;
      node.retentionMode = override === undefined ? spec?.retentionMode : override ? 'reusable' : undefined;
      node.retentionUses = override === undefined ? spec?.retentionUses : undefined;
      node.cyclic = node.ancestors.includes(selectedKey);
      reopenOrphanedRecipesRef.current();
      bump();
      setNodeMenu(null);
    },
    [bump, root],
  );

  useEffect(() => setNodeMenu(null), [tab]);

  const treeOpeningPack = useMemo<TreeOpeningPack>(
    () => ({
      categories: data.categories,
      loadRecipe: data.getRecipe,
      choicesFor: key => choicesFor(key, graphDirection),
    }),
    [choicesFor, data.categories, data.getRecipe, graphDirection],
  );

  const showOpenedTree = useCallback(
    (prepared: PreparedTree) => {
      const built = prepared.build(root, recipeTreeContext());
      if (built.lostBranches.length > 0) {
        console.warn('A recipe tree was opened without the steps this pack no longer has.', built);
        setIncomplete(built);
      }
      setOpening(null);
      needsFitRef.current = true;
      // A branch that was left out may have been where a recipe was open for several places. One
      // that could not be fetched stays as it is, so that the tree can still find it another time.
      if (built.lostBranches.length > 0 && prepared.unreachableCount === 0) {
        reopenOrphanedRecipesRef.current();
      }
      bump();
    },
    [bump, recipeTreeContext, root],
  );

  useEffect(() => {
    if (opening) {
      if (opening.kind === 'shared') onTreeTaken();
      return;
    }
    const budget = budgetFor(root);
    if (graphRecipeRef) {
      const requested: SourceChoice = {
        t: 'recipe',
        ref: graphRecipeRef,
        allowFluidTransfer: true,
        ...(graphRecipeSelections ? {ingredientSelections: graphRecipeSelections} : {}),
      };
      if (graphDirection === 'inputs') setPreferredSource(graphRootKey, requested);
      applyChoice(root, requested, {budget});
      return;
    }
    const preferred = preferredSourceFor(graphRootKey);
    if (preferred) {
      applyChoice(root, preferred, {budget});
      return;
    }
    const choices = choicesFor(graphRootKey);
    if (choices.length === 1) applyOnlyChoiceWithErrorHandling(root, choices[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a screen starts its tree once.
  }, []);

  useEffect(() => {
    // Saving a tree that is still opening would replace it with its bare start.
    if (!isActive || opening) return;
    const saved = persistGraphSession(data.descriptor, root, graphDirection);
    if (!saved && !warnedUnsavedRef.current) {
      setMessage(
        'This tree is too large to save. It stays open, but reopening the app brings back its last saved version.',
      );
    }
    warnedUnsavedRef.current = !saved;
  }, [data.descriptor, graphDirection, isActive, opening, root, version]);

  // Recomputed against `version` so a focus survives the branch under it being expanded, and
  // resolves to null the moment its node stops existing rather than blanking the canvas.
  const focus = useMemo(
    () => treeFocus(root, focusNodeId),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version tracks in-place tree edits.
    [root, focusNodeId, version],
  );
  const focusVisibleNodeIds = focus?.visibleNodeIds;
  const focusLabel = useMemo(() => {
    const focusedKey = focus?.pathKeys[focus.pathKeys.length - 1];
    if (!focusedKey) return null;
    return itemNameFor(focusedKey);
  }, [focus, itemNameFor]);
  const focusBranch = useCallback((node: ItemTreeNode) => {
    setFocusNodeId(current => (current === node.id ? null : node.id));
    setNodeMenu(null);
    needsFitRef.current = true;
  }, []);
  const clearFocus = useCallback(() => {
    setFocusNodeId(null);
    needsFitRef.current = true;
  }, []);

  // Under the map the tree can wait: laying out a large one for every recipe set there would make
  // the map stutter.
  const laidOutVersionRef = useRef(version);
  if (!showMap) laidOutVersionRef.current = version;
  const laidOutVersion = laidOutVersionRef.current;
  const graphLayout = useMemo(
    () => {
      if (!radialLayout) {
        return {
          graph: layoutTree(root, compactMode, true, showRootActions, focusVisibleNodeIds),
          fallback: null as string | null,
        };
      }
      try {
        return {
          graph: layoutRadialTree(
            root,
            compactMode,
            graphDirection === 'outputs'
              ? item => usagesFor(item.key).length === 0
              : undefined,
            true,
            showRootActions,
            focusVisibleNodeIds,
          ),
          fallback: null as string | null,
        };
      } catch (error) {
        console.error(
          'Radial layout could not place this tree; the standard large-tree layout is being used.',
          error,
        );
        return {
          graph: layoutTree(root, compactMode, true, showRootActions, focusVisibleNodeIds),
          fallback: 'This tree is too complex for Radial placement, so the standard layout is shown.',
        };
      }
    },
    [
      root,
      laidOutVersion,
      compactMode,
      radialLayout,
      focusVisibleNodeIds,
      graphDirection,
      usagesFor,
      showRootActions,
    ],
  );
  const graph = graphLayout.graph;
  const graphRef = useRef(graph);
  graphRef.current = graph;
  nodeCountRef.current = graph.nodes.length;
  const openNodeMenu = useCallback(
    (node: ItemTreeNode, pointer?: NodeActionPointer) => {
      const laidNode = showMap
        ? undefined
        : graphRef.current.nodes.find(candidate => candidate.item.id === node.id);
      const currentTransform = transformRef.current;
      let anchor: NodeContextAnchor = laidNode
        ? {
            x: currentTransform.x + (laidNode.x + laidNode.w / 2) * currentTransform.scale,
            y: currentTransform.y + (laidNode.y + laidNode.h / 2) * currentTransform.scale,
          }
        : {
            x: viewportRef.current.w / 2,
            y: viewportRef.current.h / 2,
          };

      if (pointer && (showMap || Platform.OS === 'web')) {
        const element = wrapRef.current as unknown as HTMLElement | null;
        const rect = element?.getBoundingClientRect?.();
        const clientX = pointer.clientX ?? pointer.pageX;
        const clientY = pointer.clientY ?? pointer.pageY;
        if (rect && Number.isFinite(clientX) && Number.isFinite(clientY)) {
          // The app can be shown larger or smaller than it is laid out.
          const scale = rect.width > 0 ? viewportRef.current.w / rect.width : 1;
          anchor = {
            x: ((clientX as number) - rect.left) * scale,
            y: ((clientY as number) - rect.top) * scale,
          };
        }
      }

      setShowRootActions(false);
      setNodeMenu({node, anchor});
    },
    [showMap],
  );
  const treatNodeAsTool = useCallback(
    (node: ItemTreeNode, isTool: boolean) => {
      // One place picked is one place marked. Sweeping every node asking for the same item, which is
      // what the per-recipe override did, turned one decision into an opinion about the rest of the
      // tree -- and the rest of the tree may well want the thing consumed.
      setCatalyst(node, isTool);
      node.nonConsumed = isTool;
      node.retentionMode = isTool ? 'reusable' : undefined;
      node.retentionUses = undefined;
      setNodeMenu(null);
      bump();
      const parent = parentRecipeSource(root, node);
      const ref = parent?.kind === 'recipe' ? parent.ref : undefined;
      if (!parent || parent.direction !== 'inputs' || !ref) return;
      const reusable = isTool;
      const category = data.categories[ref[0]];
      // Still reported: "this recipe keeps this ingredient" is a claim about the pack's data, and
      // worth sending whether or not the rest of the tree is marked with it.
      console.info('A recipe ingredient retention override was changed.', {
        packSlug: data.descriptor.slug,
        publicationId: data.descriptor.publicationId,
        recipeRef: ref,
        categoryId: category?.id ?? null,
        recipeId: parent.recipe?.id ?? null,
        itemKey: node.key,
        itemName: data.itemsByKey.get(node.key)?.n ?? null,
        reusable,
      });
      void reportRecipeRetentionOverride(
        data.descriptor,
        ref,
        node.key,
        reusable,
      ).catch(error => {
        console.error('The manual recipe retention report could not be recorded.', error);
        setMessage('The tool override was saved locally; its report could not be sent.');
      });
    },
    [bump, data, setCatalyst],
  );
  const treeTotals = useMemo(() => {
    if (graphDirection === 'outputs') return emptyTreeCalculation();
    // A collapsed branch keeps its subtree, so folding one away is a view change rather than a
    // decision to gather that item directly. It matters most at the root, which is the thing being
    // built rather than an ingredient: counting a collapsed root as an input replaced the entire
    // checklist with a single line asking for the item the user is trying to make.
    const totals = calculateTreeTotals(root, useByproducts, {
      resolveDeferredRecipeSource: expandRecipesOnce
        ? createDeferredRecipeSourceResolver(root, graphDirection)
        : undefined,
    });
    const byName = (a: TreeTotal, b: TreeTotal) =>
      itemNameFor(a.key).localeCompare(itemNameFor(b.key));
    totals.inputs.sort(byName);
    totals.prerequisites.sort(byName);
    totals.byproductCredits.sort(byName);
    totals.byproducts.sort(byName);
    return totals;
  }, [
    root,
    version,
    itemNameFor,
    graphDirection,
    useByproducts,
    expandRecipesOnce,
  ]);
  const supplyEdges = useMemo(
    () =>
      byproductSupplyEdges(graph.nodes, treeTotals.byproductCoverageByNode.values()),
    [graph, treeTotals],
  );
  const isFromAfar =
    !exportingTree && shouldUseLowDetailGraph(transform.scale, graph.nodes.length);
  /** One canvas for all of it but the starting item, which stays a real node with its controls. */
  const showOverview = Platform.OS === 'web' && isFromAfar && !showMap;
  const lowDetailGraph = Platform.OS !== 'web' && lowDetailEnabled && isFromAfar;
  const renderedGraph = useMemo(() => {
    // The map covers all of it, and a large tree is thousands of elements to keep up to date.
    if (showMap) return {nodes: [], edges: [], supplyEdges: [], culled: true};
    if (exportingTree) {
      return {
        nodes: graph.nodes,
        edges: graph.edges,
        supplyEdges,
        culled: false,
      };
    }
    if (showOverview) {
      const nodes = graph.nodes.filter(({item}) => item.id === 'root');
      return {nodes, edges: [], supplyEdges: [], culled: true};
    }
    const visible = visibleGraphElements(
      graph,
      cullingTransform,
      viewportSize,
      // Must match the margin `shouldRecomputeCulling` counts on, or a pan runs off the drawn part.
      GRAPH_VIEWPORT_OVERSCAN,
      // Kept at every tier: the lines are what make this read as a tree rather than as loose
      // chips, and they are the cheapest thing on the canvas -- a plain rect each.
      true,
    );
    const visibleSupplyEdges = lowDetailGraph
      ? []
      : visibleEdges(supplyEdges, cullingTransform, viewportSize);
    return {...visible, supplyEdges: visibleSupplyEdges};
  }, [
    cullingTransform,
    exportingTree,
    graph,
    lowDetailGraph,
    showMap,
    showOverview,
    supplyEdges,
    viewportSize,
  ]);
  const showNodeAmounts = shouldShowNodeAmounts(transform.scale, exportingTree);
  const displayedAmountFor = useCallback(
    (node: ItemTreeNode) =>
      graphDirection === 'outputs'
        ? node.amount === undefined
          ? 1
          : node.amount
        : requiredAmountFor(node, treeTotals),
    [graphDirection, treeTotals],
  );
  const isCollapsedBranch = useCallback(
    (node: ItemTreeNode) =>
      !node.source &&
      !node.deferredRecipeExpansion &&
      node.id !== 'root' &&
      preferredSources[node.key] !== undefined,
    [preferredSources],
  );

  const [focusedSourceId, setFocusedSourceId] = useState<string | null>(null);
  const focusByproductProducer = useCallback(
    (sourceId: string) => {
      const laidSource = graphRef.current.nodes.find(node => node.id === sourceId);
      const viewport = viewportRef.current;
      if (!laidSource || viewport.w <= 0 || viewport.h <= 0) {
        console.error('The byproduct-producing recipe could not be located in the current graph.', {
          sourceId,
        });
        return;
      }
      const scale = transformRef.current.scale;
      applyTransform({
        x: viewport.w / 2 - (laidSource.x + laidSource.w / 2) * scale,
        y: viewport.h / 2 - (laidSource.y + laidSource.h / 2) * scale,
        scale,
      });
      setFocusedSourceId(sourceId);
    },
    [applyTransform],
  );

  const handleCollapsedIngredientTap = useCallback(
    (node: ItemTreeNode, defaultAction: () => void) => {
      if (blockRecursiveExpansion(node, 'tap collapsed ingredient')) return;
      if (node.deferredRecipeExpansion) {
        defaultAction();
        return;
      }
      const coverage = treeTotals.byproductCoverageByNode.get(node.id);
      if (!coverage) {
        defaultAction();
        return;
      }
      if (coverage.remainingAmount > 0) {
        openPickerWithErrorHandling(node, coverage);
        return;
      }
      const producer = [...coverage.allocations].sort(
        (left, right) => right.amount - left.amount,
      )[0];
      if (!producer) {
        console.error('A completed byproduct ingredient has no producing recipe allocation.', {
          nodeId: node.id,
          itemKey: node.key,
        });
        return;
      }
      focusByproductProducer(producer.producerSourceId);
    },
    [focusByproductProducer, openPickerWithErrorHandling, treeTotals],
  );

  const handleCompactNodeTap = useCallback(
    (node: ItemTreeNode, radial = false) => {
      if (node.id === 'root') {
        onItemTap(node);
        return;
      }
      handleCollapsedIngredientTap(node, () =>
        node.deferredRecipeExpansion || radial
          ? onItemTap(node)
          : openPickerWithErrorHandling(node),
      );
    },
    [handleCollapsedIngredientTap, onItemTap, openPickerWithErrorHandling],
  );
  const handleItemNodeTap = useCallback(
    (node: ItemTreeNode) => {
      if (node.id === 'root') {
        onItemTap(node);
        return;
      }
      handleCollapsedIngredientTap(node, () => onItemTap(node));
    },
    [handleCollapsedIngredientTap, onItemTap],
  );
  /** What the overview has to know about a node to draw it as it looks close up. */
  const overviewStateOf = useCallback(
    ({item, kind, source}: LaidNode): NodeState => {
      const isOpen = kind === 'source';
      const deferred = !!item.deferredRecipeExpansion;
      const canOpen =
        !isRecursiveItemNode(item) &&
        (deferred || choicesFor(item.key, graphDirection, item.alternatives).length > 0);
      return {
        terminal: isOpen ? source?.inputs.length === 0 : !canOpen,
        byproductCoverage: treeTotals.byproductCoverageByNode.get(item.id),
        focused: isOpen && source?.id === focusedSourceId,
        collapsedBranch: isCollapsedBranch(item),
        deferredDuplicate: deferred,
      };
    },
    [choicesFor, focusedSourceId, graphDirection, isCollapsedBranch, treeTotals],
  );
  const overviewTitleOf = useCallback(
    ({item}: LaidNode, name: string) =>
      `${name} ${formatIngredientQuantity(item.key, displayedAmountFor(item))}`,
    [displayedAmountFor],
  );
  const handleOverviewTap = useCallback(
    (laid: LaidNode, onHeader: boolean) => {
      const {item} = laid;
      if (compactMode || laid.radial) {
        const {terminal, byproductCoverage} = overviewStateOf(laid);
        if (laid.kind === 'item' && terminal && !byproductCoverage) return;
        if (!item.loading) handleCompactNodeTap(item, laid.radial === true);
      } else if (laid.kind === 'item') handleItemNodeTap(item);
      else if (onHeader || lowDetailEnabled) onItemTap(item);
      else {
        // A recipe too small to read: have a closer look at it.
        const middle = {x: laid.x + laid.w / 2, y: laid.y + laid.h / 2};
        const closer = {...transformRef.current, scale: RECIPE_READING_SCALE};
        applyTransform(transformCenteredOn(middle, closer, viewportRef.current));
      }
    },
    [
      applyTransform,
      compactMode,
      handleCompactNodeTap,
      handleItemNodeTap,
      lowDetailEnabled,
      onItemTap,
      overviewStateOf,
    ],
  );
  const handleOverviewActions = useCallback(
    (laid: LaidNode, pointer: NodeActionPointer) => openNodeMenu(laid.item, pointer),
    [openNodeMenu],
  );
  const handleNodeInfo = useCallback(
    (node: ItemTreeNode) => openItem(node.key),
    [openItem],
  );
  const handleNodeSwap = useCallback(
    (node: ItemTreeNode) => openPickerWithErrorHandling(node),
    [openPickerWithErrorHandling],
  );

  const handleTreeTotalIngredientTap = useCallback(
    (total: TreeTotal, kind: TreeTotalTargetKind) => {
      const node = findTreeTotalTarget(root, total, kind);
      if (!node) {
        console.error('A tree-total ingredient could not be resolved to a graph node.', {
          itemKey: total.key,
          tag: total.tag,
          totalKind: kind,
        });
        return;
      }
      handleCollapsedIngredientTap(node, () => {
        if (compactMode && !radialLayout) {
          openPickerWithErrorHandling(node);
          return;
        }
        onItemTap(node);
      });
    },
    [
      compactMode,
      handleCollapsedIngredientTap,
      onItemTap,
      openPickerWithErrorHandling,
      radialLayout,
    ],
  );

  const rootName = itemNameFor(graphRootKey);
  const rootExportName = safeExportFilename(rootName);

  const portableTreeJson = useCallback(async () => {
    const session = serializeGraphSession(root, graphDirection);
    const tree = await exportPortableTree(session, data.descriptor, data);
    // Not indented: a tree path is a list of numbers, and giving each its own line doubled the size
    // of the file, enough to push a large tree past the limit for opening it again.
    return JSON.stringify(tree);
  }, [data, graphDirection, root]);

  // Account sync. Declared after `portableTreeJson` because that serializer is what gets synced.
  const {owner: treeSyncOwner, noteLocalTree, flushLocalTree} = useTreeSync();
  // True until this screen's content has been reported once, and again after every reload:
  // whatever is serialized next was loaded, not edited, so the sync layer must not upload it over
  // the copy it came from. Tracked even while signed out, because the account session usually
  // resolves after a saved tree has already been restored.
  const treeLoadedSinceSyncRef = useRef(true);
  const reportedOwnerRef = useRef<string | null>(null);
  useEffect(() => {
    if (opening) {
      treeLoadedSinceSyncRef.current = true;
      return;
    }
    if (!treeSyncOwner || !isActive) return;
    // A code entered or an account signed in while the tree was open counts as loading it too.
    const restored = treeLoadedSinceSyncRef.current || reportedOwnerRef.current !== treeSyncOwner;
    reportedOwnerRef.current = treeSyncOwner;
    treeLoadedSinceSyncRef.current = false;
    noteLocalTree(buildId, portableTreeJson, restored);
  }, [
    buildId,
    isActive,
    noteLocalTree,
    opening,
    portableTreeJson,
    treeSyncOwner,
    version,
  ]);
  useEffect(() => () => flushLocalTree(buildId), [buildId, flushLocalTree]);

  const shareCurrentTree = useCallback(async () => {
    const json = await portableTreeJson();
    return sharePortableTree(`${rootExportName}-tree.mrtree.json`, json);
  }, [portableTreeJson, rootExportName]);

  const shareCurrentTreeLink = useCallback(async () => {
    const url = await createSharedTreeLink(await portableTreeJson());
    return {url, message: await shareLink(url)};
  }, [portableTreeJson]);

  const importTree = useCallback(
    async (raw: string) => {
      await onImportTree(raw);
      setShowTreeShare(false);
    },
    [onImportTree],
  );

  const closeTreeShare = useCallback(() => {
    setShowTreeShare(false);
  }, []);

  const exportTotals = useCallback(() => {
    try {
      const csv = buildTreeTotalsCsv(treeTotals, (key, tag) =>
        displayIngredientName(
          itemNameFor(key),
          tag,
          data.descriptor.minecraftVersion,
        ),
      );
      downloadBlob(
        `${rootExportName}-resources.csv`,
        new Blob([csv], {type: 'text/csv;charset=utf-8'}),
      );
      setMessage('Resource list exported.');
    } catch (error) {
      console.error('Tree resource-list export failed.', error);
      setMessage(error instanceof Error ? error.message : 'Resource-list export failed.');
    }
  }, [
    data.descriptor.minecraftVersion,
    itemNameFor,
    rootExportName,
    treeTotals,
  ]);

  const exportTreeImage = useCallback(async () => {
    if (Platform.OS !== 'web') {
      setMessage('High-quality tree export is currently available in the web viewer.');
      return;
    }
    const source = anchorRef.current as unknown as HTMLElement | null;
    if (!source) {
      console.error('The tree could not be exported before it was drawn.');
      setMessage('The tree is still being drawn. Try again in a moment.');
      return;
    }
    const currentGraph = graphRef.current;

    setExportingTree(true);
    setMessage('Rendering high-quality PNG…');
    try {
      const width = Math.ceil(currentGraph.maxX - currentGraph.minX + GRAPH_EXPORT_PADDING * 2);
      const height = Math.ceil(currentGraph.maxY - currentGraph.minY + GRAPH_EXPORT_PADDING * 2);
      const {renderTiledPng} = await import('./tiledPng');
      const result = await renderTiledPng({
        source,
        logicalWidth: width,
        logicalHeight: height,
        sourceLeft: GRAPH_EXPORT_PADDING - currentGraph.minX,
        sourceTop: GRAPH_EXPORT_PADDING - currentGraph.minY,
        requestedScale: GRAPH_EXPORT_PIXEL_RATIO,
        backgroundColor: theme.bg,
        onProgress: (completedTiles, totalTiles) => {
          setMessage(`Rendering PNG tile ${completedTiles} of ${totalTiles}…`);
        },
      });
      if (result.plan.scale < GRAPH_EXPORT_PIXEL_RATIO) {
        console.warn('Tree PNG resolution was capped by the tiled export safety budget.', {
          requestedScale: GRAPH_EXPORT_PIXEL_RATIO,
          appliedScale: result.plan.scale,
          outputWidth: result.plan.outputWidth,
          outputHeight: result.plan.outputHeight,
          outputPixels: result.plan.outputPixels,
          tiles: result.plan.totalTiles,
        });
      }
      downloadBlob(`${rootExportName}-tree.png`, result.blob);
      setMessage(
        `Tree exported at ${result.plan.scale}× resolution using ` +
          `${result.plan.totalTiles} ${result.plan.totalTiles === 1 ? 'tile' : 'tiles'}.`,
      );
    } catch (error) {
      console.error('High-quality tree PNG export failed.', error);
      setMessage(error instanceof Error ? error.message : 'Tree PNG export failed.');
    } finally {
      setExportingTree(false);
    }
  }, [rootExportName]);

  /** @returns false when the viewport isn't measurable yet (hidden tab) */
  const fitView = useCallback(() => {
    const g = graphRef.current;
    const vp = viewportRef.current;
    if (vp.w === 0 || vp.h === 0) return false;
    const start = g.nodes.find(({item}) => item.id === 'root');
    applyTransform(
      graphFitTransform(
        vp,
        g,
        start ? {x: start.x + start.w / 2, y: start.y + start.h / 2} : {x: 0, y: 0},
      ),
    );
    return true;
  }, [applyTransform]);
  const fitIfNeeded = useCallback(() => {
    if (!needsFitRef.current || !fitView()) return false;
    // A tree that starts with a recipe is fitted once more when that is there.
    needsFitRef.current = Boolean(root.loading);
    return true;
  }, [fitView, root]);

  useEffect(() => {
    if (fitIfNeeded()) {
      anchorNodeRef.current = null;
      return;
    }
    // Runs after the relayout the tap caused: shift the canvas by however far the pinned node
    // moved, so it ends up back under the finger and the rest of the tree moves around it.
    const pinned = anchorNodeRef.current;
    anchorNodeRef.current = null;
    if (!pinned) return;
    const laid = graph.nodes.find(candidate => candidate.item.id === pinned.id);
    if (!laid) return;
    const current = transformRef.current;
    const nextX = pinned.screenX - (laid.x + laid.w / 2) * current.scale;
    const nextY = pinned.screenY - (laid.y + laid.h / 2) * current.scale;
    if (Math.abs(nextX - current.x) < 0.5 && Math.abs(nextY - current.y) < 0.5) return;
    applyTransform({...current, x: nextX, y: nextY});
  }, [applyTransform, fitIfNeeded, graph]);

  const recenterOnGraphPoint = useCallback(
    (graphPoint: {x: number; y: number}) => {
      const vp = viewportRef.current;
      if (vp.w === 0 || vp.h === 0) return;
      applyTransform(transformCenteredOn(graphPoint, transformRef.current, vp));
    },
    [applyTransform],
  );
  const openMap = useCallback(() => {
    setShowMap(true);
    setShowRootActions(false);
    setMapSeen(true);
    saveGraphToggle('mapSeen', true);
  }, []);
  /** Goes from the map to the last step of a path in the tree, unfolding what hides it. */
  const showInTree = useCallback(
    (path: readonly ItemTreeNode[]) => {
      const node = path[path.length - 1];
      setShowMap(false);
      for (const above of path.slice(0, -1)) unfold(above);
      if (focusVisibleNodeIds && !focusVisibleNodeIds.has(node.id)) setFocusNodeId(null);
      const {w, h} = viewportRef.current;
      const current = transformRef.current;
      applyTransform({...current, scale: Math.max(READABLE_SCALE, current.scale)});
      anchorNodeRef.current = {id: node.id, screenX: w / 2, screenY: h / 2};
      bump();
    },
    [applyTransform, bump, focusVisibleNodeIds, unfold],
  );
  // Stable identity, or the memo on the overview cannot hold across a pan.
  const minimapStyle = useMemo(
    () =>
      [
        styles.minimap,
        Platform.OS === 'web' ? ({zoom: interfaceZoom} as unknown as object) : null,
      ] as unknown as object,
    [interfaceZoom],
  );
  const minimapVisible = useMemo(
    () => isPanning && isActive && tab === 'graph' && shouldShowMinimap(graph, viewportSize, transform),
    [graph, isActive, isPanning, tab, transform, viewportSize],
  );
  // Wheel and pinch both arrive as a stream rather than as single events, so they coalesce the
  // same way a drag does.
  const zoomAt = useCallback((px: number, py: number, factor: number) => {
    const current = transformRef.current;
    const scale = Math.min(4, Math.max(0.12, current.scale * factor));
    const k = scale / current.scale;
    scheduleTransform({
      x: px - (px - current.x) * k,
      y: py - (py - current.y) * k,
      scale,
    });
  }, [scheduleTransform]);

  const toggleLowDetail = useCallback(() => {
    setLowDetailEnabled(current => {
      saveGraphToggle('fastZoom', !current);
      return !current;
    });
  }, []);

  const toggleCompactMode = useCallback(() => {
    needsFitRef.current = true;
    setCompactMode(current => {
      saveGraphToggle('compact', !current);
      return !current;
    });
  }, []);

  const toggleRadialLayout = useCallback(() => {
    needsFitRef.current = true;
    setRadialLayout(current => {
      saveGraphToggle('radial', !current);
      return !current;
    });
  }, []);

  const updateExpandRecipesOnce = useCallback(
    (value: boolean, persistPreference = true) => {
      expandRecipesOnceRef.current = value;
      setExpandRecipesOnce(value);
      needsFitRef.current = true;
      if (persistPreference) {
        saveGraphToggle('unique', value);
      }

      if (value) {
        const duplicates = duplicateRecipeExpansions(root, graphDirection);
        for (const {node, expansion} of duplicates) {
          releaseByproductFulfillments(root, node);
          node.source = undefined;
          node.deferredRecipeExpansion = expansion;
          node.collapsedSource = undefined;
        }
      } else {
        for (const node of deferredRecipeExpansionNodes(root)) {
          const expansion = node.deferredRecipeExpansion;
          if (!expansion) continue;
          node.deferredRecipeExpansion = undefined;
          // Turning Unique off asks for the duplicates themselves, not for a deep cascade under
          // every one of them, so each still expands within its own budget.
          void applyRecipeChoice(node, expansion, {budget: budgetFor(node)});
        }
      }
      bump();
    },
    [applyRecipeChoice, bump, graphDirection],
  );

  const canOpen = useMemo(() => {
    const known = new Map<string, boolean>();
    return ({key, alternatives}: ItemTreeNode) => {
      let has = known.get(key);
      if (has === undefined) {
        has = choicesFor(key, graphDirection, alternatives).length > 0;
        known.set(key, has);
      }
      return has;
    };
  }, [choicesFor, graphDirection]);
  /**
   * On the map an item is a single thing, so its recipe goes for all of its places. It is applied
   * right away when it is remembered or the only one there is, unless another one is asked for.
   */
  const setRecipeEverywhere = useCallback(
    (place: ItemTreeNode, wantsAnother: boolean) => {
      if (place.loading || blockRecursiveExpansion(place, 'set recipe on the map')) return;
      const choices = choicesFor(place.key, graphDirection, place.alternatives);
      const preferred = preferredSourceFor(place.key, place.alternatives);
      const known = wantsAnother ? null : preferred ?? (choices.length === 1 ? choices[0] : null);
      if (graphDirection === 'inputs' && !expandRecipesOnceRef.current) {
        const all = recipeCount(root) + preferredSourceTargets(root, place).length;
        if (all > MOST_REPEATED_RECIPES) {
          updateExpandRecipesOnce(true, false);
          setMessage(
            'This tree is getting very large, so each recipe is now open only once. The amounts still count every place.',
          );
        }
      }
      if (known === null) {
        void openPicker(place, treeTotals.byproductCoverageByNode.get(place.id), graphDirection, true)
          .catch(reportPickerFailure);
      } else if (known === preferred && graphDirection === 'inputs') {
        applyPreferredSourceAcrossTree(place, known, budgetFor(place));
      } else {
        applyOnlyChoiceWithErrorHandling(place, known);
      }
    },
    [
      applyOnlyChoiceWithErrorHandling,
      applyPreferredSourceAcrossTree,
      budgetFor,
      choicesFor,
      graphDirection,
      openPicker,
      preferredSourceFor,
      reportPickerFailure,
      root,
      treeTotals,
      updateExpandRecipesOnce,
    ],
  );

  const toggleCommunityAutoExpand = useCallback(async () => {
    if (graphDirection !== 'inputs') return;
    if (communityAutoExpandLoading) {
      communityFavoriteRequestRef.current += 1;
      communityAutoExpandRef.current = false;
      communityPreferredSourcesRef.current = {};
      setCommunityAutoExpand(false);
      setCommunityAutoExpandLoading(false);
      bump();
      return;
    }
    if (communityAutoExpandRef.current) {
      communityFavoriteRequestRef.current += 1;
      communityAutoExpandRef.current = false;
      communityPreferredSourcesRef.current = {};
      setCommunityAutoExpand(false);
      bump();
      return;
    }

    const requestId = communityFavoriteRequestRef.current + 1;
    communityFavoriteRequestRef.current = requestId;
    setCommunityAutoExpandLoading(true);
    try {
      const favorites = await loadCommunityRecipeFavorites(data.descriptor);
      if (communityFavoriteRequestRef.current !== requestId) return;
      const communitySources: PreferredSources = {};
      for (const favorite of favorites) {
        // The API guarantees at least one favorite. Validate again at the point
        // where aggregate data can affect the graph, and ignore stale recipe refs.
        if (favorite.count < 1) continue;
        const exists = (data.index[favorite.itemKey]?.p ?? []).some(
          ref =>
            ref[0] === favorite.recipeRef[0] &&
            ref[1] === favorite.recipeRef[1] &&
            !data.metaCategories.has(ref[0]) &&
            !isDefaultDisabledRecipeCategory(data.categories[ref[0]]),
        );
        if (exists) communitySources[favorite.itemKey] = {t: 'recipe', ref: favorite.recipeRef};
      }
      if (Object.keys(communitySources).length === 0) {
        setMessage('No community recipe favorites are available for this pack version yet.');
        return;
      }
      console.info('Community favorites are ready for automatic expansion.', {
        packSlug: data.descriptor.slug,
        publicationId: data.descriptor.publicationId,
        receivedFavoriteCount: favorites.length,
        availableFavoriteCount: Object.keys(communitySources).length,
      });
      communityPreferredSourcesRef.current = communitySources;
      communityAutoExpandRef.current = true;
      setCommunityAutoExpand(true);

      const isCurrentRun = () =>
        communityFavoriteRequestRef.current === requestId && communityAutoExpandRef.current;
      let redrawAt = Date.now() + AUTO_EXPAND_REDRAW_MS;
      const expandedNodes = await autoExpandPreferredNodes(
        root,
        node => preferredSourceFor(node.key),
        async (node, preferred) => {
          if (preferred.t !== 'recipe') {
            applyChoice(node, preferred, {partOfRun: true});
            return;
          }
          await applyRecipeChoice(node, preferred, {partOfRun: true});
          // The run gets to these one at a time. Asking for their recipes together keeps it from
          // waiting for each one in turn.
          for (const input of node.source?.inputs ?? []) {
            const next = preferredSourceFor(input.key);
            if (next?.t === 'recipe') void data.getRecipe(next.ref).catch(() => undefined);
          }
        },
        {
          shouldContinue: isCurrentRun,
          onStep: async () => {
            if (Date.now() < redrawAt || !isCurrentRun()) return;
            bump();
            await nextFrame();
            redrawAt = Date.now() + AUTO_EXPAND_REDRAW_MS;
          },
          // Nothing is favourited for this item, by the user or anyone else, so the run asks
          // rather than walking past it and reporting a tree it quietly declined to fill in.
          resolveMissingSource: async node => {
            if (!isCurrentRun()) return false;
            bump();
            return requestSourceChoice(node);
          },
        },
      );
      if (communityFavoriteRequestRef.current !== requestId) return;
      const groupedEntries = new Map<string, AutoExpandSummaryEntry>();
      for (const node of expandedNodes) {
        const source = node.source;
        if (source?.kind !== 'recipe' || !source.ref) continue;
        const id = `${node.key}|${source.ref[0]}:${source.ref[1]}`;
        const existing = groupedEntries.get(id);
        if (existing) {
          existing.count += 1;
          continue;
        }
        groupedEntries.set(id, {
          id,
          itemName: displayIngredientName(
            itemNameFor(node.key),
            node.tag,
            data.descriptor.minecraftVersion,
          ),
          recipeTitle: source.catTitle ?? source.recipe?.id ?? `Recipe ${source.ref.join(':')}`,
          count: 1,
        });
      }
      setAutoExpandSummary([...groupedEntries.values()]);
      if (expandedNodes.length === 0) {
        setMessage(
          'Auto expand is on. No unexpanded nodes in this tree currently match a community favorite.',
        );
      }
      bump();
    } catch (error) {
      console.error('Community recipe favorites could not be loaded for auto expand.', error);
      setMessage('Community favorites could not be loaded.');
    } finally {
      if (communityFavoriteRequestRef.current === requestId) {
        setCommunityAutoExpandLoading(false);
      }
    }
  }, [
    applyChoice,
    applyRecipeChoice,
    bump,
    communityAutoExpandLoading,
    data.categories,
    data.descriptor,
    data.getRecipe,
    data.index,
    itemNameFor,
    data.metaCategories,
    graphDirection,
    preferredSourceFor,
    requestSourceChoice,
  ]);

  const updateUseByproducts = useCallback((value: boolean) => {
    setUseByproducts(value);
    saveGraphToggle('byproducts', value);
  }, []);

  const {publish: publishGraphTotals} = useGraphTotals();
  const resourceTapHandlerRef = useRef((total: TreeTotal) => {
    handleTreeTotalIngredientTap(total, 'input');
  });
  resourceTapHandlerRef.current = total => handleTreeTotalIngredientTap(total, 'input');
  const onResourceTap = useCallback((total: TreeTotal) => {
    resourceTapHandlerRef.current(total);
  }, []);
  // Held in refs so the published identity is stable: these change with the tree, and a new function
  // on every edit would re-render every row in the resources list for a one-row change.
  const changeRecipeRef = useRef((node: ItemTreeNode) => {
    openPickerWithErrorHandling(node, treeTotals.byproductCoverageByNode.get(node.id));
  });
  changeRecipeRef.current = node => {
    if (node.id === 'root') {
      openRootPicker('inputs');
      return;
    }
    openPickerWithErrorHandling(node, treeTotals.byproductCoverageByNode.get(node.id));
  };
  const onChangeRecipe = useCallback((node: ItemTreeNode) => {
    changeRecipeRef.current(node);
  }, []);
  const selectAlternativeRef = useRef(selectNodeAlternative);
  selectAlternativeRef.current = selectNodeAlternative;
  const onSelectAlternative = useCallback((node: ItemTreeNode, selectedKey: string) => {
    selectAlternativeRef.current(node, selectedKey);
  }, []);
  const treatAsToolRef = useRef(treatNodeAsTool);
  treatAsToolRef.current = treatNodeAsTool;
  const onTreatAsTool = useCallback((node: ItemTreeNode, isTool: boolean) => {
    treatAsToolRef.current(node, isTool);
  }, []);
  useEffect(() => {
    // A tree that is still opening is a lone item, which has nothing to list.
    if (!isActive || opening) return undefined;
    publishGraphTotals({
      rootKey: graphRootKey,
      // The production plan is edited in place, so version is what tells this it moved.
      rootAmount: root.productionPlan?.amount ?? root.amount ?? 1,
      totals: treeTotals,
      root,
      version,
      visibleNodeIds: focusVisibleNodeIds,
      onToggleNode: onItemTap,
      onSelectAlternative,
      onChangeRecipe,
      onTreatAsTool,
      useByproducts,
      onUseByproductsChange: updateUseByproducts,
      onResourceTap,
      onExportCsv: exportTotals,
      lookupPending: pickerLookup !== null,
    });
    // Left published on unmount rather than cleared: clearing races the next tree's publish and
    // would blank the resources tab while switching between open trees.
    return undefined;
  }, [
    exportTotals,
    focusVisibleNodeIds,
    graphRootKey,
    isActive,
    onChangeRecipe,
    onItemTap,
    onResourceTap,
    onSelectAlternative,
    onTreatAsTool,
    opening,
    pickerLookup,
    publishGraphTotals,
    root,
    treeTotals,
    updateUseByproducts,
    useByproducts,
    version,
  ]);

  // Native web listeners handle browser behaviors that React Native Web's
  // responder and inherited userSelect style do not consistently suppress in Safari.
  const canvasCleanup = useRef<(() => void) | null>(null);
  const setCanvasRef = useCallback(
    (view: View | null) => {
      wrapRef.current = view;
      canvasCleanup.current?.();
      canvasCleanup.current = null;
      const el = view as unknown as HTMLElement | null;
      if (el && typeof el.addEventListener === 'function') {
        const onWheel = (e: WheelEvent) => {
          e.preventDefault();
          const rect = el.getBoundingClientRect();
          const viewport = viewportRef.current;
          if (viewport.w <= 0 || viewport.h <= 0) {
            console.error('Graph wheel zoom was ignored because the viewport is not measurable.', {
              viewport,
            });
            return;
          }
          const point = graphViewportPointFromClient(
            e.clientX,
            e.clientY,
            rect,
            {width: viewport.w, height: viewport.h},
          );
          zoomAt(point.x, point.y, graphWheelZoomFactor(e.deltaY, e.deltaMode));
        };
        const preventNativeDrag = (e: Event) => e.preventDefault();
        const preventPagePinch = (event: Event) => {
          const touchEvent = event as TouchEvent;
          if (!touchEvent.touches || touchEvent.touches.length >= 2) {
            event.preventDefault();
          }
        };

        // Safari can begin text selection before PanResponder crosses its movement
        // threshold. Capture selection and image-drag events at the canvas boundary.
        el.style.setProperty('user-select', 'none');
        el.style.setProperty('-webkit-user-select', 'none');
        el.style.setProperty('touch-action', 'none');
        el.style.setProperty('overscroll-behavior', 'contain');
        el.addEventListener('wheel', onWheel, {passive: false});
        el.addEventListener('touchstart', preventPagePinch, {passive: false});
        el.addEventListener('touchmove', preventPagePinch, {passive: false});
        el.addEventListener('gesturestart', preventNativeDrag, {passive: false});
        el.addEventListener('gesturechange', preventNativeDrag, {passive: false});
        el.addEventListener('selectstart', preventNativeDrag, true);
        el.addEventListener('dragstart', preventNativeDrag, true);
        canvasCleanup.current = () => {
          el.removeEventListener('wheel', onWheel);
          el.removeEventListener('touchstart', preventPagePinch);
          el.removeEventListener('touchmove', preventPagePinch);
          el.removeEventListener('gesturestart', preventNativeDrag);
          el.removeEventListener('gesturechange', preventNativeDrag);
          el.removeEventListener('selectstart', preventNativeDrag, true);
          el.removeEventListener('dragstart', preventNativeDrag, true);
        };
      } else if (Platform.OS === 'web' && view) {
        console.warn('Graph canvas could not attach native pan-suppression listeners.');
      }
    },
    [zoomAt],
  );

  // Drag to pan, two-finger pinch to zoom.
  const panOrigin = useRef<PanGestureOrigin | null>(null);
  const pinchDist = useRef(0);
  const pinching = useRef(false);
  const clearWebSelection = useCallback(() => {
    if (Platform.OS !== 'web') return;
    try {
      globalThis.getSelection?.()?.removeAllRanges();
    } catch (error) {
      console.warn('Graph canvas could not clear the active browser selection.', error);
    }
  }, []);
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: event => event.nativeEvent.touches?.length === 2,
        onStartShouldSetPanResponderCapture: event => event.nativeEvent.touches?.length === 2,
        onMoveShouldSetPanResponder: (_e, g) =>
          Math.abs(g.dx) + Math.abs(g.dy) > 6 || g.numberActiveTouches === 2,
        onMoveShouldSetPanResponderCapture: (_e, g) =>
          Math.abs(g.dx) + Math.abs(g.dy) > 6 || g.numberActiveTouches === 2,
        onPanResponderGrant: (_event, gesture) => {
          setIsPanning(false);
          clearWebSelection();
          onSwipeSuppressChange?.(true);
          panOrigin.current = capturePanGestureOrigin(
            transformRef.current,
            gesture.dx,
            gesture.dy,
          );
          pinchDist.current = 0;
          pinching.current = false;
        },
        onPanResponderMove: (e, g) => {
          const touches = e.nativeEvent.touches;
          if (touches && touches.length === 2) {
            setIsPanning(false);
            const dx = touches[0].pageX - touches[1].pageX;
            const dy = touches[0].pageY - touches[1].pageY;
            const dist = Math.hypot(dx, dy);
            if (pinchDist.current > 0) {
              const cx = (touches[0].locationX + touches[1].locationX) / 2;
              const cy = (touches[0].locationY + touches[1].locationY) / 2;
              zoomAt(cx, cy, graphPinchZoomFactor(dist, pinchDist.current));
            }
            pinchDist.current = dist;
            pinching.current = true;
            return;
          }
          pinchDist.current = 0;
          if (pinching.current) {
            // PanResponder's dx/dy continue across the entire gesture. Rebase
            // after a pinch so lifting one finger cannot snap back to the old origin.
            pinching.current = false;
            panOrigin.current = capturePanGestureOrigin(transformRef.current, g.dx, g.dy);
            return;
          }
          if (!panOrigin.current) {
            console.error('Graph pan received movement without a gesture origin.');
            return;
          }
          setIsPanning(true);
          scheduleTransform(transformForPanGesture(panOrigin.current, g.dx, g.dy));
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderRelease: () => {
          setIsPanning(false);
          panOrigin.current = null;
          pinchDist.current = 0;
          pinching.current = false;
          onSwipeSuppressChange?.(false);
        },
        onPanResponderTerminate: () => {
          setIsPanning(false);
          panOrigin.current = null;
          pinchDist.current = 0;
          pinching.current = false;
          onSwipeSuppressChange?.(false);
        },
      }),
    [scheduleTransform, clearWebSelection, onSwipeSuppressChange, zoomAt],
  );

  const treeShareModal = (
    <TreeShareModal
      visible={isActive && showTreeShare}
      mode="share"
      interfaceZoom={interfaceZoom}
      onClose={closeTreeShare}
      onShare={shareCurrentTree}
      onShareLink={shareCurrentTreeLink}
      onImport={importTree}
      onChooseFile={pickPortableTreeFile}
    />
  );

  const graphSettingOptions = useMemo<GraphSettingOption[]>(() => {
    const closeAfter = (run: () => void) => () => {
      onToggleGraphControls();
      run();
    };
    const options: GraphSettingOption[] = [];
    if (graphDirection === 'inputs') {
      options.push({
        key: 'use-byproducts',
        label: 'Use byproducts',
        description: 'Count what a recipe returns against what the tree still needs',
        kind: 'toggle',
        active: useByproducts,
        metricsId: 'graph.totals.use-byproducts',
        onPress: () => updateUseByproducts(!useByproducts),
      });
    }
    options.push(
      {
        key: 'radial',
        label: 'Radial layout',
        description: 'Arrange the tree outward from its root instead of top to bottom',
        kind: 'toggle',
        active: radialLayout,
        metricsId: 'graph.control.radial',
        onPress: toggleRadialLayout,
      },
      {
        key: 'compact',
        label: 'Compact nodes',
        description: 'Smaller nodes, so more of the tree fits on screen',
        kind: 'toggle',
        active: compactMode,
        metricsId: 'graph.control.compact',
        onPress: toggleCompactMode,
      },
      {
        key: 'unique',
        label: 'Unique recipes',
        description:
          'Expand each recipe once, and mark duplicates instead of repeating them',
        kind: 'toggle',
        active: expandRecipesOnce,
        metricsId: 'graph.control.expand-once',
        onPress: () => updateExpandRecipesOnce(!expandRecipesOnce),
      },
    );
    if (graphDirection === 'inputs' && !/^local-[a-f0-9]{16}$/u.test(data.descriptor.slug)) {
      options.push({
        key: 'auto-expand',
        label: communityAutoExpandLoading
          ? communityAutoExpand
            ? 'Auto expand · Expanding…'
            : 'Auto expand · Loading…'
          : 'Auto expand',
        description: 'Fill the tree in using the recipes other players favourited',
        kind: 'toggle',
        active: communityAutoExpand,
        metricsId: 'graph.control.community-auto-expand',
        onPress: () => void toggleCommunityAutoExpand(),
      });
    }
    options.push(
      {
        key: 'export-png',
        label: exportingTree ? 'Export HQ PNG · Rendering…' : 'Export HQ PNG',
        description:
          Platform.OS === 'web'
            ? 'Render the whole tree as a high-resolution image'
            : 'Available in the web viewer',
        kind: 'action',
        metricsId: 'graph.totals.export-png',
        onPress: exportingTree ? () => {} : closeAfter(() => void exportTreeImage()),
      },
      {
        key: 'share',
        label: 'Share this tree',
        description: 'Send the tree as a file, or open one you were sent',
        kind: 'action',
        metricsId: 'graph.control.share',
        onPress: closeAfter(() => {
          setShowTreeShare(true);
        }),
      },
      {
        key: 'clear-all',
        label: 'Clear all',
        description: 'Discard this tree entirely',
        kind: 'action',
        destructive: true,
        metricsId: 'graph.control.clear-all',
        onPress: closeAfter(clearAllExpansions),
      },
    );
    if (openTreeCount > 1) {
      options.push({
        key: 'close-tree',
        label: 'Close this tree',
        description: 'Leave the other open trees alone',
        kind: 'action',
        metricsId: 'graph.control.close-tree',
        onPress: closeAfter(onClose),
      });
    }
    return options;
  }, [
    clearAllExpansions,
    communityAutoExpand,
    communityAutoExpandLoading,
    compactMode,
    data.descriptor.slug,
    expandRecipesOnce,
    graphDirection,
    onClose,
    onToggleGraphControls,
    openTreeCount,
    exportTotals,
    exportTreeImage,
    exportingTree,
    radialLayout,
    toggleCommunityAutoExpand,
    toggleCompactMode,
    toggleRadialLayout,
    updateExpandRecipesOnce,
    updateUseByproducts,
    useByproducts,
  ]);

  // Memoized, because a fresh object each render would rebuild every node.
  const rootNodeActions = useMemo<RootNodeActionProps | undefined>(
    () =>
      showRootActions
        ? {
            amount: root.productionPlan?.amount ?? root.amount ?? 1,
            onAmountChange: updateRootRequestedAmount,
            onChangeRecipe: () => openRootPicker('inputs'),
            onAddUsedBy: () => openRootPicker('outputs'),
          }
        : undefined,
    // version: the production plan is edited in place on the root.
    [openRootPicker, root, showRootActions, updateRootRequestedAmount, version],
  );

  /**
   * The element lists are memoized, not just the components in them. A pan changes only the
   * transform, and a profile of one showed ten milliseconds of a sixteen millisecond frame
   * inside the refresh observer: with the culled set now steady between frames, holding these
   * arrays by identity lets React skip the whole graph subtree instead of rebuilding an element
   * and a props object for every node and edge on its way to the same result.
   */
  const edgeElements = useMemo(
    () => renderedGraph.edges.map((e, i) => (
            <View
              key={`e${i}`}
              style={[
                styles.edge,
                {
                  left: e.x,
                  top: e.y,
                  width: e.w,
                  height: e.h,
                  transform:
                    e.angle === undefined
                      ? undefined
                      : [{rotate: `${String(e.angle)}rad`}],
                },
              ]}
            />
          )),
    [renderedGraph],
  );
  const supplyEdgeElements = useMemo(
    () => !lowDetailGraph && renderedGraph.supplyEdges.map(edge => (
            <View
              key={`byproduct:${edge.targetNodeId}:${edge.producerSourceId}`}
              pointerEvents="none"
              style={[
                styles.byproductSupplyEdge,
                {
                  left: edge.x,
                  top: edge.y,
                  width: edge.w,
                  height: edge.h,
                  transform: [{rotate: `${String(edge.angle ?? 0)}rad`}],
                },
              ]}
            />
          )),
    [lowDetailGraph, renderedGraph],
  );
  const nodeElements = useMemo(
    () => renderedGraph.nodes.map(n => {
            if (lowDetailGraph) {
              return (
                <LowDetailNodeView
                  key={n.id}
                  x={n.x}
                  y={n.y}
                  w={n.w}
                  h={n.h}
                  node={n.item}
                  expanded={n.kind === 'source'}
                  onActions={openNodeMenu}
                  onTap={onItemTap}
                />
              );
            }
            const isRoot = n.item.id === 'root';
            const recursive = isRecursiveItemNode(n.item);
            const deferred = !!n.item.deferredRecipeExpansion;
            const coverage = treeTotals.byproductCoverageByNode.get(n.item.id);
            const choiceCount = recursive
              ? 0
              : choicesFor(n.item.key, graphDirection, n.item.alternatives).length;
            const terminalLabel = recursive
              ? 'recursive input, expansion disabled'
              : graphDirection === 'outputs'
                ? 'no outputs'
                : 'no inputs';
            return compactMode || n.radial ? (
              <CompactItemNodeView
                key={n.id}
                x={
                  compactMode && isRoot
                    ? attachedRootVisualX(
                        n.x,
                        n.w,
                        radialLayout,
                        showRootActions,
                      )
                    : n.x
                }
                y={n.y}
                node={n.item}
                requiredAmount={displayedAmountFor(n.item)}
                byproductCoverage={coverage}
                isRoot={isRoot}
                selectable={isRoot || (!recursive && (deferred || !!coverage || choiceCount > 0))}
                terminal={recursive || (!deferred && choiceCount === 0)}
                terminalLabel={terminalLabel}
                radial={n.radial === true}
                radialRoot={radialLayout && isRoot}
                branchLabel={n.compactBranch === true}
                showLabel
                showAmounts={showNodeAmounts}
                collapsedBranch={isCollapsedBranch(n.item)}
                deferredDuplicate={deferred}
                rootActions={isRoot ? rootNodeActions : undefined}
                onChangeRecipe={!isRoot && coverage && choiceCount > 0 ? onChangeRecipe : undefined}
                radialTap={n.radial === true}
                onTap={handleCompactNodeTap}
                onActions={openNodeMenu}
              />
            ) : n.kind === 'item' ? (
              <ItemNodeView
                key={n.id}
                x={n.x}
                y={n.y}
                node={n.item}
                requiredAmount={displayedAmountFor(n.item)}
                byproductCoverage={coverage}
                isRoot={isRoot}
                expandable={deferred ? !recursive : choiceCount > 0}
                collapsedBranch={isCollapsedBranch(n.item)}
                deferredDuplicate={deferred}
                terminalLabel={terminalLabel}
                showAmounts={showNodeAmounts}
                rootActions={isRoot ? rootNodeActions : undefined}
                onTap={handleItemNodeTap}
                onInfo={handleNodeInfo}
                onActions={openNodeMenu}
              />
            ) : (
              <SourceNodeView
                key={n.id}
                x={n.x}
                y={n.y}
                w={n.w}
                h={n.h}
                item={n.item}
                requiredAmount={displayedAmountFor(n.item)}
                byproductCoverage={coverage}
                source={n.source!}
                isRoot={isRoot}
                radialRoot={radialLayout && isRoot}
                focused={n.source?.id === focusedSourceId}
                animateMobs={animateMobs}
                showAmounts={showNodeAmounts}
                rootActions={isRoot ? rootNodeActions : undefined}
                canSwap={!isRoot && choiceCount > 1}
                onCollapse={onItemTap}
                onSwap={handleNodeSwap}
                onInfo={handleNodeInfo}
                onActions={openNodeMenu}
              />
            );
          }),
    [
      animateMobs,
      choicesFor,
      compactMode,
      displayedAmountFor,
      focusedSourceId,
      graphDirection,
      handleCompactNodeTap,
      handleItemNodeTap,
      handleNodeInfo,
      handleNodeSwap,
      isCollapsedBranch,
      onChangeRecipe,
      onItemTap,
      openNodeMenu,
      radialLayout,
      renderedGraph,
      rootNodeActions,
      showNodeAmounts,
      treeTotals,
    ],
  );

  const graphMenuScaleStyle =
    Platform.OS === 'web'
      ? ({zoom: interfaceZoom} as unknown as object)
      : {transform: [{scale: interfaceZoom}], transformOrigin: 'top right', maxWidth: `${96 / interfaceZoom}%`} as const;
  /** Web zoom enlarges the insets of a control along with it; a native transform does not. */
  const insetScale = Platform.OS === 'web' ? 1 : interfaceZoom;
  const noticesStyle = [
    graphMenuScaleStyle,
    Platform.OS !== 'web' && {transformOrigin: 'bottom left'},
    {
      left: CANVAS_EDGE_INSET,
      // The overview sits in the other corner while the tree is being moved.
      right: CANVAS_EDGE_INSET + (minimapVisible ? MINIMAP_MAX_WIDTH + 8 : 0),
      bottom: CANVAS_EDGE_INSET + (FIT_CONTROL_SIZE + 10) * insetScale,
    },
  ];
  const suggestMap = !mapSeen && !opening && graph.nodes.length >= SUGGEST_MAP_FROM;
  const nodeMenuDirection: GraphDirection =
    nodeMenu?.node.id === 'root' ? 'inputs' : graphDirection;
  const nodeMenuChoiceCount = nodeMenu
    ? choicesFor(
        nodeMenu.node.key,
        nodeMenuDirection,
        nodeMenu.node.alternatives,
      ).length
    : 0;
  const nodeMenuHasRememberedSource = nodeMenu
    ? !!preferredSourceFor(nodeMenu.node.key, nodeMenu.node.alternatives)
    : false;
  const nodeMenuPlacement = nodeMenu
    ? nodeContextMenuPlacement(
        nodeMenu.anchor,
        {width: viewportSize.w, height: viewportSize.h},
        interfaceZoom,
      )
    : null;

  return (
    <View style={styles.root}>
      <View
        ref={setCanvasRef}
        style={[styles.canvas, noSelect]}
        onLayout={e => {
          const nextViewport = {
            w: e.nativeEvent.layout.width,
            h: e.nativeEvent.layout.height,
          };
          viewportRef.current = nextViewport;
          setViewportSize(current =>
            current.w === nextViewport.w && current.h === nextViewport.h
              ? current
              : nextViewport,
          );
          // The graph tab mounts hidden; fit once it actually gets a size.
          fitIfNeeded();
        }}
        {...responder.panHandlers}>
        {showOverview && (
          <TreeOverviewCanvas
            graph={graph}
            supplyEdges={supplyEdges}
            transform={transform}
            viewport={viewportSize}
            plain={lowDetailEnabled}
            stateOf={overviewStateOf}
            titleOf={overviewTitleOf}
            onTap={handleOverviewTap}
            onActions={handleOverviewActions}
          />
        )}
        {/*
          Keep translation outside the detailed web scale layer. Detailed nodes
          use CSS zoom for crisp text and pixel art. From afar the web draws all
          but the starting item on the canvas above.
        */}
        <Animated.View
          style={[
            styles.anchor,
            Platform.OS !== 'web' && styles.nativeAnchor,
            // Translated with a transform rather than left/top on both web tiers: left and top
            // are layout properties, so panning reflowed every node in the tree each frame, while
            // a transform is composited. Scale still belongs to the inner layer below, so this
            // keeps translation outside it exactly as before.
            Platform.OS === 'web'
              ? ({
                  transform: [
                    {translateX: displayTransform.x},
                    {translateY: displayTransform.y},
                  ],
                  willChange: 'transform',
                } as unknown as object)
              : movingStyle,
          ]}>
          <View
            ref={anchorRef}
            collapsable={false}
            style={[
              styles.anchor,
              Platform.OS !== 'web' && styles.nativeAnchor,
              Platform.OS === 'web' && !displayTransform.nativeScale
                ? ({zoom: displayTransform.scale} as unknown as object)
                : null,
            ]}>
            {edgeElements}
            {supplyEdgeElements}
            {nodeElements}
          </View>
        </Animated.View>
      </View>

      {!showMap && (
        <>
          <View
            style={[styles.controls, graphMenuScaleStyle]}
            onLayout={event => {
              const {height} = event.nativeEvent.layout;
              setControlsHeight(current => (current === height ? current : height));
            }}>
            {showGraphControls && Platform.OS === 'web' && (
              <View style={styles.controlOptions}>
                <GraphControlButton
                  label="Radial"
                  metricsId="graph.control.radial"
                  active={radialLayout}
                  onPress={toggleRadialLayout}
                />
                <GraphControlButton
                  label="Compact"
                  metricsId="graph.control.compact"
                  active={compactMode}
                  onPress={toggleCompactMode}
                />
                <GraphControlButton
                  label="Unique"
                  accessibilityLabel="Use unique recipes"
                  metricsId="graph.control.expand-once"
                  active={expandRecipesOnce}
                  onPress={() => updateExpandRecipesOnce(!expandRecipesOnce)}
                />
                {Platform.OS === 'web' && (
                  <GraphControlButton
                    label="Fast zoom"
                    accessibilityLabel={
                      lowDetailEnabled
                        ? 'Draw full detail when zoomed out'
                        : 'Draw zoomed-out trees as flat chips so they stay interactive'
                    }
                    metricsId="graph.control.low-detail"
                    active={lowDetailEnabled}
                    onPress={toggleLowDetail}
                  />
                )}
                {/* Everything past this point is an action rather than a view toggle, and none of it
                    is reached often enough to earn a permanent row across a phone's canvas. */}
                <GraphControlButton
                  label="More ⋯"
                  accessibilityLabel={showMoreControls ? 'Hide more graph actions' : 'Show more graph actions'}
                  metricsId="graph.control.more"
                  active={showMoreControls}
                  onPress={() => setShowMoreControls(value => !value)}
                />
              </View>
            )}
            <TouchableOpacity
              {...signalTarget('graph.control.menu')}
              accessibilityRole="button"
              accessibilityLabel={
                Platform.OS === 'web'
                  ? showGraphControls
                    ? 'Collapse graph controls'
                    : 'Expand graph controls'
                  : 'Open graph settings'
              }
              {...controlState({expanded: showGraphControls})}
              style={[
                controlStyles.ctrlBtn,
                styles.controlMenuBtn,
                Platform.OS === 'web' && !showGraphControls && styles.controlMenuBtnCollapsed,
                showGraphControls && Platform.OS === 'web' && controlStyles.ctrlBtnActive,
              ]}
              onPress={onToggleGraphControls}>
              <View style={controlStyles.ctrlBtnContent}>
                {Platform.OS === 'web' ? (
                  <>
                    {!showGraphControls && (
                      <Text style={[controlStyles.ctrlBtnText, noSelect]}>Graph controls</Text>
                    )}
                    <DisclosureChevron
                      expanded={showGraphControls}
                      color={showGraphControls ? theme.accent : theme.text}
                      size={18}
                      strokeWidth={2.4}
                    />
                  </>
                ) : (
                  <AppIcon name="graphSettings" color={theme.text} />
                )}
              </View>
            </TouchableOpacity>
          </View>
          {showGraphControls && showMoreControls && Platform.OS === 'web' && (
            <View
              style={[
                styles.moreControls,
                controlsHeight > 0 ? {top: CONTROLS_TOP_INSET + controlsHeight + 6} : null,
                graphMenuScaleStyle,
              ]}>
              {graphDirection === 'inputs' && !/^local-[a-f0-9]{16}$/u.test(data.descriptor.slug) && (
                <GraphControlButton
                  label={
                    communityAutoExpandLoading
                      ? communityAutoExpand
                        ? 'Expanding…'
                        : 'Loading…'
                      : communityAutoExpand
                        ? 'Auto expand on'
                        : 'Auto expand'
                  }
                  accessibilityLabel={
                    communityAutoExpand
                      ? 'Stop automatically expanding community favorite recipes'
                      : 'Automatically expand community favorite recipes'
                  }
                  metricsId="graph.control.community-auto-expand"
                  active={communityAutoExpand}
                  onPress={() => void toggleCommunityAutoExpand()}
                />
              )}
              {graphDirection === 'inputs' && (
                <GraphControlButton
                  label="Use byproducts"
                  accessibilityLabel={
                    useByproducts
                      ? 'Stop counting byproducts against what the tree needs'
                      : 'Count byproducts against what the tree needs'
                  }
                  metricsId="graph.totals.use-byproducts"
                  active={useByproducts}
                  onPress={() => updateUseByproducts(!useByproducts)}
                />
              )}
              <GraphControlButton
                label={exportingTree ? 'Rendering…' : 'Export HQ PNG'}
                accessibilityLabel="Export the tree as a high-resolution image"
                metricsId="graph.totals.export-png"
                onPress={() => {
                  if (exportingTree) return;
                  setShowMoreControls(false);
                  void exportTreeImage();
                }}
              />
              <GraphControlButton
                label="Share"
                metricsId="graph.control.share"
                onPress={() => {
                  setShowMoreControls(false);
                  setShowTreeShare(true);
                }}
              />
              <GraphControlButton
                label="Clear all"
                accessibilityLabel="Discard this recipe tree entirely"
                metricsId="graph.control.clear-all"
                onPress={() => {
                  setShowMoreControls(false);
                  clearAllExpansions();
                }}
              />
              {openTreeCount > 1 && (
                <GraphControlButton
                  label="Close tree"
                  accessibilityLabel="Close this recipe tree"
                  metricsId="graph.control.close-tree"
                  onPress={() => {
                    setShowMoreControls(false);
                    onClose();
                  }}
                />
              )}
            </View>
          )}
          <TouchableOpacity
            {...signalTarget('graph.control.fit')}
            accessibilityRole="button"
            accessibilityLabel="Fit graph to view"
            style={[
              controlStyles.ctrlBtn,
              styles.fitControl,
              graphMenuScaleStyle,
              Platform.OS !== 'web' && {transformOrigin: 'bottom left'},
            ]}
            onPress={fitView}>
            <Text style={[controlStyles.ctrlBtnText, styles.fitControlIcon]}>⛶</Text>
          </TouchableOpacity>
          {onOpenGuide && (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Open graph info and guide"
              style={[
                controlStyles.ctrlBtn,
                styles.fitControl,
                graphMenuScaleStyle,
                {left: CANVAS_EDGE_INSET + (FIT_CONTROL_SIZE + 8) * insetScale},
                Platform.OS !== 'web' && {transformOrigin: 'bottom left'},
              ]}
              onPress={onOpenGuide}>
              <AppIcon name="info" color={theme.text} />
            </TouchableOpacity>
          )}
          <View
            style={[
              styles.mapControl,
              graphMenuScaleStyle,
              {left: CANVAS_EDGE_INSET + (FIT_CONTROL_SIZE + 8) * (onOpenGuide ? 2 : 1) * insetScale},
              Platform.OS !== 'web' && {transformOrigin: 'bottom left'},
            ]}>
            <GraphControlButton
              icon="map"
              label="Map"
              accessibilityLabel="Show the whole tree as a map"
              metricsId="graph.map.open"
              onPress={openMap}
            />
          </View>
        </>
      )}
      <TreeNotices style={noticesStyle}>
        {suggestMap && (
          <TreeNotice
            text="The map shows all of this tree on one screen."
            action={{label: 'Open map', onPress: openMap}}
            onDismiss={() => {
              setMapSeen(true);
              saveGraphToggle('mapSeen', true);
            }}
          />
        )}
        {graphLayout.fallback && !showMap && <TreeNotice warning text={graphLayout.fallback} />}
        {notice && <TreeNotice warning text={notice} onDismiss={onDismissNotice} />}
        {incomplete && !showMap && (
          <TreeNotice
            warning
            text={incompleteTreeText(incomplete)}
            action={{label: 'Details', onPress: () => setShowLostBranches(true)}}
            onDismiss={() => setIncomplete(null)}
          />
        )}
        {message && <TreeNotice text={message} onDismiss={() => setMessage(null)} />}
      </TreeNotices>
      {focus && !showMap && (
        <TouchableOpacity
          {...signalTarget('graph.focus.clear')}
          accessibilityRole="button"
          accessibilityLabel={`Focused on ${focusLabel}. Show the whole tree.`}
          style={[
            styles.focusChip,
            controlsHeight > 0 ? {top: CONTROLS_TOP_INSET + controlsHeight + 6} : null,
            graphMenuScaleStyle,
          ]}
          onPress={clearFocus}>
          <Text style={[styles.focusChipText, noSelect]} numberOfLines={1}>
            Focused: {focusLabel}
          </Text>
          <Text style={[styles.focusChipClear, noSelect]}>Show all ✕</Text>
        </TouchableOpacity>
      )}
      {minimapVisible && !showMap && (
        <GraphMinimap
          layout={graph}
          transformRef={transformRef}
          watchTransform={watchTransform}
          viewport={viewportSize}
          onRecenter={recenterOnGraphPoint}
          style={minimapStyle}
        />
      )}
      {showMap && (
        <TreeMapView
          tree={{
            root,
            version,
            direction: graphDirection,
            totals: treeTotals,
            amountFor: displayedAmountFor,
            canOpen,
          }}
          startAt={focus && focusNodeId}
          onSetRecipe={setRecipeEverywhere}
          onRemoveRecipe={unsetRecipes}
          isInFront={isActive && tab === 'graph' && !nodeMenu && !pickerLookup}
          onClose={() => setShowMap(false)}
          onShowInTree={showInTree}
          onOpenItem={openItem}
          onMenu={openNodeMenu}
          onGrab={onSwipeSuppressChange}
        />
      )}
      {Platform.OS !== 'web' && (
        <GraphSettingsSheet
          visible={isActive && tab === 'graph' && showGraphControls}
          options={graphSettingOptions}
          onClose={onToggleGraphControls}
        />
      )}
      {pickerLookup && (
        <View
          style={styles.recipeLookupBackdrop}
          accessibilityViewIsModal
          accessibilityLabel={pickerLookup.title}>
          <View style={[styles.recipeLookupCard, graphMenuScaleStyle]}>
            <ActivityIndicator color={theme.accent} size="large" />
            <Text style={styles.recipeLookupTitle}>{pickerLookup.title}</Text>
            <Text style={styles.recipeLookupHint}>Loading recipe options…</Text>
            <TouchableOpacity
              {...signalTarget('graph.source-lookup.cancel')}
              accessibilityRole="button"
              accessibilityLabel="Cancel recipe lookup"
              style={styles.recipeLookupCancel}
              onPress={cancelPickerLookup}>
              <Text style={styles.recipeLookupCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
      {isActive && drivingThePicker && picker && (
        <PickerModal
          visible
          interfaceZoom={interfaceZoom}
          contentZoom={contentZoom}
          onContentZoomChange={onContentZoomChange}
          onContentZoomComplete={onContentZoomComplete}
          title={picker.title}
          direction={picker.target.id === 'root' ? picker.direction : undefined}
          onDirectionChange={
            picker.target.id === 'root'
              ? direction => {
                  if (direction === picker.direction) return;
                  void openPicker(
                    picker.target,
                    picker.byproductCoverage,
                    direction,
                  ).catch(error => {
                    console.error('The root recipe direction could not be changed.', {
                      itemKey: picker.target.key,
                      direction,
                      error,
                    });
                  });
                }
              : undefined
          }
          options={visiblePickerEntries(picker, hiddenRecipeStages).map(entry => entry.option)}
          rememberSource={picker.rememberSource}
          onRememberSourceChange={
            picker.direction === 'inputs'
              ? rememberSource =>
                  setPicker(current => (current ? {...current, rememberSource} : current))
              : undefined
          }
          filterLabel={
            picker.identifiedFluidTransferCount > 0
              ? 'Fluid container transfers'
              : undefined
          }
          filterHint={
            picker.identifiedFluidTransferCount > 0
              ? `Hidden by default · ${picker.identifiedFluidTransferCount} identified option${picker.identifiedFluidTransferCount === 1 ? '' : 's'}`
              : undefined
          }
          filterValue={picker.showFluidTransfers}
          onFilterValueChange={
            picker.identifiedFluidTransferCount > 0
              ? showFluidTransfers =>
                  setPicker(current => (current ? {...current, showFluidTransfers} : current))
              : undefined
          }
          recipeStageCounts={pickerRecipeStageCounts(picker)}
          hiddenRecipeStages={hiddenRecipeStages}
          onToggleRecipeStage={toggleRecipeStage}
          collapsedGroupKeys={picker.collapsedGroupKeys}
          onToggleGroup={togglePickerGroup}
          groupProgress={picker.recipeGroupProgress}
          onLoadGroup={groupKey => void loadPickerRecipeGroup(groupKey)}
          onClose={() => setPicker(null)}
          onSelectAlternative={(i, selectionKey, selectedKey) => {
            setPicker(current => {
              if (!current) {
                console.error(
                  'An ingredient alternative was selected after its source picker closed.',
                  {selectedIndex: i, selectionKey, selectedKey},
                );
                return current;
              }
              const visibleEntries = visiblePickerEntries(current, hiddenRecipeStages);
              const entry = visibleEntries[i];
              if (entry?.choice.t !== 'recipe' || !entry.recipe) {
                console.error(
                  'An ingredient alternative was selected for a non-recipe source.',
                  {
                    selectedIndex: i,
                    selectionKey,
                    selectedKey,
                    optionCount: visibleEntries.length,
                  },
                );
                return current;
              }
              const displayedSlot = entry.option.inputs?.find(
                input =>
                  (input.selectionKey ?? input.key) === selectionKey &&
                  input.alternatives.includes(selectedKey),
              );
              if (!displayedSlot) {
                console.error(
                  'The selected ingredient alternative is not present in the displayed recipe slot.',
                  {selectedIndex: i, selectionKey, selectedKey},
                );
                return current;
              }
              const choice: RecipeSourceChoice = {
                ...entry.choice,
                ingredientSelections: {
                  ...entry.choice.ingredientSelections,
                  [selectionKey]: selectedKey,
                },
              };
              const nextEntry = pickerEntryFor(
                current.target.key,
                choice,
                entry.recipe,
                current.direction,
              );
              const standardIndex = current.standardEntries.indexOf(entry);
              if (standardIndex >= 0) {
                const standardEntries = [...current.standardEntries];
                standardEntries[standardIndex] = nextEntry;
                return {...current, standardEntries};
              }
              if (!current.showFluidTransfers) {
                console.error(
                  'A hidden fluid-transfer recipe received an ingredient alternative selection.',
                  {selectedIndex: i, selectionKey, selectedKey},
                );
                return current;
              }
              const fluidIndex = current.fluidTransferEntries.indexOf(entry);
              const fluidTransferEntries = [...current.fluidTransferEntries];
              if (!fluidTransferEntries[fluidIndex]) {
                console.error(
                  'The selected fluid-transfer recipe index is outside the picker entries.',
                  {selectedIndex: i, fluidIndex},
                );
                return current;
              }
              fluidTransferEntries[fluidIndex] = nextEntry;
              return {...current, fluidTransferEntries};
            });
          }}
          onOpenMachine={machineKey => {
            openItem(machineKey);
          }}
          onSelect={i => {
            // Recorded rather than resolved here: the effect below settles the prompt once the
            // picker has actually closed, so the waiting run reads a node that has its source.
            pickerSelectionMadeRef.current = true;
            const p = picker;
            const entries = visiblePickerEntries(p, hiddenRecipeStages);
            const selectedEntry = entries[i];
            const choice = selectedEntry?.choice;
            if (!choice) {
              console.error('The selected source index was not present in the picker.', {
                selectedIndex: i,
                optionCount: entries.length,
              });
              return;
            }
            if (blockRecursiveExpansion(p.target, 'select picker source')) {
              setPicker(null);
              return;
            }
            if (p.productionPlan && choice.t === 'recipe') {
              p.target.productionPlan = {...p.productionPlan};
            }
            if (p.target.id === 'root' && p.direction === 'outputs') {
              if (choice.t !== 'recipe' || !selectedEntry.recipe) {
                console.error('A root usage selection was missing its loaded recipe.', {
                  itemKey: p.target.key,
                  selectedIndex: i,
                  recipeRef: choice.t === 'recipe' ? choice.ref : undefined,
                });
                return;
              }
              const usageStart = usageGraphStart(selectedEntry.recipe);
              if (!usageStart) {
                console.error('A root usage recipe has no product to promote to the graph root.', {
                  itemKey: p.target.key,
                  recipeRef: choice.ref,
                });
                return;
              }
              setPicker(null);
              openRecipeInGraph(
                usageStart.rootKey,
                choice.ref,
                usageStart.direction,
                usedAspectSource(data.categories[choice.ref[0]], p.target.key),
              );
              return;
            }
            setPicker(null);
            if (p.target.id === 'root' && p.direction !== graphDirection) {
              if (p.direction === 'inputs') {
                setPreferredSource(p.target.key, p.rememberSource ? choice : null);
              }
              changeGraphDirection(
                treeId,
                p.direction,
                choice.t === 'recipe' ? choice.ref : null,
              );
              return;
            }
            if (p.direction === 'outputs') {
              p.target.source = undefined;
              applyChoice(p.target, choice, {budget: budgetFor(p.target)});
              return;
            }
            if (p.target.source) {
              releaseByproductFulfillments(root, p.target);
            }
            p.target.source = undefined;
            if (p.byproductCoverage && p.byproductCoverage.remainingAmount > 0) {
              p.target.byproductFulfillment = {
                creditedAmount: p.byproductCoverage.creditedAmount,
                allocations: p.byproductCoverage.allocations.map(allocation => ({
                  ...allocation,
                })),
              };
            }
            setPreferredSource(p.target.key, p.rememberSource ? choice : null);
            if (p.rememberSource || p.everywhere) {
              applyPreferredSourceAcrossTree(p.target, choice, budgetFor(p.target));
              return;
            }
            applyChoice(p.target, choice, {budget: budgetFor(p.target)});
          }}
        />
      )}
      {isActive && drivingThePicker && nodeMenu && nodeMenuPlacement && (
        <NodeActionMenu
          node={nodeMenu.node}
          interfaceZoom={interfaceZoom}
          placement={nodeMenuPlacement}
          canSetRecipe={nodeMenuChoiceCount > 0}
          hasRememberedSource={nodeMenuHasRememberedSource}
          amount={
            nodeMenu.node.id === 'root'
              ? root.productionPlan?.amount ?? root.amount ?? 1
              : undefined
          }
          onClose={() => setNodeMenu(null)}
          onSelectAlternative={selectedKey =>
            selectNodeAlternative(nodeMenu.node, selectedKey)
          }
          onSetOrChangeRecipe={() => {
            const target = nodeMenu.node;
            const coverage = treeTotals.byproductCoverageByNode.get(target.id);
            setNodeMenu(null);
            if (target.id === 'root') {
              openRootPicker('inputs');
            } else {
              openPickerWithErrorHandling(target, coverage, nodeMenuDirection);
            }
          }}
          onAddUsedBy={
            nodeMenu.node.id === 'root'
              ? () => {
                  setNodeMenu(null);
                  openRootPicker('outputs');
                }
              : undefined
          }
          onAmountChange={
            nodeMenu.node.id === 'root' ? updateRootRequestedAmount : undefined
          }
          onUnsetRecipe={() => unsetNodeRecipe(nodeMenu.node)}
          // The map shows folded branches too, and has no root node to attach controls to.
          onCollapseRecipe={showMap ? undefined : () => collapseNodeRecipe(nodeMenu.node)}
          onToggleRootControls={
            nodeMenu.node.id === 'root' && !showMap
              ? () => {
                  setShowRootActions(value => !value);
                  setNodeMenu(null);
                }
              : undefined
          }
          rootControlsShown={showRootActions}
          onFocusBranch={() => {
            setShowMap(false);
            focusBranch(nodeMenu.node);
          }}
          isFocused={focusNodeId === nodeMenu.node.id}
          treatAsTool={{
            isTool: isCatalyst(nodeMenu.node),
            onPress: () => treatNodeAsTool(nodeMenu.node, !isCatalyst(nodeMenu.node)),
          }}
        />
      )}
      {treeShareModal}
      <LostBranchesModal
        branches={isActive && showLostBranches && incomplete ? incomplete.lostBranches : null}
        itemNameFor={itemNameFor}
        interfaceZoom={interfaceZoom}
        onClose={() => setShowLostBranches(false)}
      />
      <AutoExpandSummaryModal
        entries={isActive ? autoExpandSummary : null}
        interfaceZoom={interfaceZoom}
        onClose={() => setAutoExpandSummary(null)}
      />
      {opening && (
        <TreeOpeningCard
          opened={opening}
          pack={treeOpeningPack}
          itemKey={graphRootKey}
          itemName={rootName}
          interfaceZoom={interfaceZoom}
          onReady={showOpenedTree}
          onClose={onClose}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  canvas: {flex: 1, overflow: 'hidden', backgroundColor: theme.bg},
  anchor: {position: 'absolute', left: 0, top: 0, width: 0, height: 0},
  nativeAnchor: {width: 1, height: 1},
  edge: {position: 'absolute', backgroundColor: theme.borderLight},
  byproductSupplyEdge: {
    position: 'absolute',
    borderTopWidth: 2,
    borderTopColor: theme.accentAlt,
    borderStyle: 'dotted',
    opacity: 0.55,
  },
  controls: {
    // Anchored as a genuine top bar spanning the available width, not just a top-right corner
    // box -- that width is what lets the options below wrap into extra rows instead of running
    // off the side of a narrow portrait screen.
    position: 'absolute',
    top: CONTROLS_TOP_INSET,
    left: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'flex-start',
    // Without the inline options beside it, the gear is the row's only child and would otherwise
    // sit against the left edge rather than in the corner a settings control belongs in.
    justifyContent: Platform.OS === 'web' ? 'flex-start' : 'flex-end',
    gap: 6,
  },
  recipeLookupBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 50,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(5,8,12,0.72)',
    padding: 20,
  },
  recipeLookupCard: {
    width: '100%',
    maxWidth: 360,
    alignItems: 'center',
    backgroundColor: theme.panel,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 22,
  },
  recipeLookupTitle: {
    color: theme.text,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 14,
  },
  recipeLookupHint: {color: theme.textDim, fontSize: 12, marginTop: 5},
  recipeLookupCancel: {
    minWidth: 120,
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.panelAlt,
    borderColor: theme.borderLight,
    borderWidth: 1,
    borderRadius: 8,
    marginTop: 18,
    paddingHorizontal: 18,
  },
  recipeLookupCancelText: {color: theme.text, fontSize: 13, fontWeight: '700'},
  controlOptions: {
    // Shrinks and wraps, but does not grow: growing pushed the buttons that follow it to the far
    // side of the canvas, so the bar read as two unrelated groups at opposite edges.
    flexShrink: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  /** Overflow for the actions the toggles above no longer keep on the canvas permanently. */
  moreControls: {
    position: 'absolute',
    top: 54,
    left: 10,
    right: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
    gap: 6,
    padding: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.panel,
  },
  controlMenuBtn: {
    width: 38,
    paddingHorizontal: 0,
  },
  controlMenuBtnCollapsed: {
    width: 'auto',
    minWidth: 118,
    paddingHorizontal: 10,
  },
  /** Sits under the controls, on the left, opposite the totals panel. */
  focusChip: {
    position: 'absolute',
    top: 54,
    ...(Platform.OS === 'web'
      ? {right: CANVAS_EDGE_INSET}
      : {left: CANVAS_EDGE_INSET}),
    maxWidth: '70%',
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: Platform.OS === 'web' ? 32 : 44,
    paddingHorizontal: 11,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.accent,
    backgroundColor: theme.panel,
  },
  focusChipText: {color: theme.text, fontSize: 12, fontWeight: '700', flexShrink: 1},
  focusChipClear: {color: theme.accent, fontSize: 11, fontWeight: '700'},
  /** Opposite corner from the fit control, which is the other persistent canvas affordance. */
  minimap: {
    position: 'absolute',
    right: CANVAS_EDGE_INSET,
    bottom: CANVAS_EDGE_INSET,
  },
  fitControl: {
    position: 'absolute',
    left: CANVAS_EDGE_INSET,
    bottom: CANVAS_EDGE_INSET,
    width: FIT_CONTROL_SIZE,
    paddingHorizontal: 0,
  },
  mapControl: {position: 'absolute', bottom: CANVAS_EDGE_INSET},
  fitControlIcon: {
    fontSize: 21,
    lineHeight: 21,
  },
});
