<script setup lang="ts">
/**
 * Homepage "More features": a compact, grouped list under the key cards.
 * Each row's title stands on its own; its details open beside the row on
 * mouse hover, on keyboard focus, or on click / tap (which pins it open).
 * Data comes from `moreFeatures` in docs/index.md frontmatter.
 */
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useData, withBase } from "vitepress";
import {
	FOUR_COLUMN_QUERY,
	INLINE_MODE_QUERY,
	headingToCard,
	type Point,
	opensUpward,
	pickCardSide,
	type CardSide,
} from "./feature-list-placement";

interface Item {
	icon: string;
	title: string;
	details: string;
	link: string;
}
interface Group {
	name: string;
	items: Item[];
}
interface MoreFeatures {
	title: string;
	groups: Group[];
}

const { frontmatter } = useData();
const data = computed(() => frontmatter.value.moreFeatures as MoreFeatures | undefined);

const HOVER_OPEN_MS = 120;
const HOVER_CLOSE_MS = 200;
/** How often to re-check while the pointer is heading toward an open card. */
const AIM_RECHECK_MS = 80;

const mounted = ref(false);
const inlineMode = ref(false);
const openKey = ref<string | null>(null);
const pinned = ref(false);
const side = ref<CardSide>("right");
const up = ref(false);
let noFocusOpenKey: string | null = null;
let timer: number | undefined;
/** Last mouse position over the list (updated on pointermove). */
let pointer: Point = { x: 0, y: 0 };
const root = ref<HTMLElement | null>(null);

const keyOf = (g: number, i: number) => `${g}-${i}`;
const isExternal = (link: string) => /^https?:\/\//.test(link);
/** Site links get the base and the .html suffix VitePress uses with cleanUrls off. */
function hrefOf(link: string): string {
	if (isExternal(link)) return link;
	const [p, anchor] = link.split("#");
	const page = p.endsWith("/") || p.endsWith(".html") ? p : `${p}.html`;
	return withBase(page) + (anchor ? `#${anchor}` : "");
}

function clearTimer() {
	if (timer !== undefined) window.clearTimeout(timer);
	timer = undefined;
}

function rowEl(key: string): HTMLElement | null {
	return root.value?.querySelector<HTMLElement>(`[data-key="${key}"] .hfl-row`) ?? null;
}

/** Open a row. Returns false when a hover would have to open inline. */
function open(key: string, how: "hover" | "focus" | "click"): boolean {
	clearTimer();
	const row = rowEl(key);
	let s: CardSide = "inline";
	if (!inlineMode.value && row) {
		const r = row.getBoundingClientRect();
		s = pickCardSide(r, document.documentElement.clientWidth);
	}
	if (how === "hover" && s === "inline") return false;
	side.value = s;
	up.value = false;
	openKey.value = key;
	if (s !== "inline" && row) {
		window.requestAnimationFrame(() => {
			const card = root.value?.querySelector<HTMLElement>(`[data-key="${key}"] .hfl-det`);
			if (!card || openKey.value !== key) return;
			const r = row.getBoundingClientRect();
			up.value = opensUpward(r.top, r.bottom, card.offsetHeight, window.innerHeight);
		});
	}
	return true;
}

function close() {
	clearTimer();
	openKey.value = null;
	pinned.value = false;
	up.value = false;
}

function onPointerMove(e: PointerEvent) {
	if (e.pointerType === "mouse") pointer = { x: e.clientX, y: e.clientY };
}

/** The open card's rect, when it is a side card. */
function openCardRect(): DOMRect | null {
	if (!openKey.value || side.value === "inline") return null;
	const card = root.value?.querySelector<HTMLElement>(`[data-key="${openKey.value}"] .hfl-det`);
	return card ? card.getBoundingClientRect() : null;
}

function onPointerEnter(e: PointerEvent, key: string) {
	if (e.pointerType !== "mouse" || inlineMode.value || pinned.value) return;
	pointer = { x: e.clientX, y: e.clientY };
	clearTimer();
	if (openKey.value === key) return;
	let from: Point = pointer;
	const attempt = () => {
		// Menu-aim: while the pointer keeps moving toward the open card, don't switch rows.
		const card = openCardRect();
		const moved = pointer.x !== from.x || pointer.y !== from.y;
		if (card && moved && headingToCard(from, pointer, card, side.value)) {
			from = pointer;
			timer = window.setTimeout(attempt, AIM_RECHECK_MS);
			return;
		}
		if (!open(key, "hover") && openKey.value !== null) close();
	};
	timer = window.setTimeout(attempt, HOVER_OPEN_MS);
}

function onPointerLeave(e: PointerEvent) {
	if (e.pointerType !== "mouse" || pinned.value) return;
	clearTimer();
	timer = window.setTimeout(close, HOVER_CLOSE_MS);
}

function onClick(key: string) {
	if (openKey.value === key && pinned.value) {
		close();
		return;
	}
	pinned.value = true;
	open(key, "click");
}

function onFocusIn(e: FocusEvent, key: string) {
	const t = e.target as HTMLElement;
	if (!t.classList.contains("hfl-row") || !t.matches(":focus-visible")) return;
	if (noFocusOpenKey === key) return;
	if (openKey.value !== key) {
		pinned.value = false;
		open(key, "focus");
	}
}

function onFocusOut(e: FocusEvent) {
	const li = e.currentTarget as HTMLElement;
	const to = e.relatedTarget as Node | null;
	if (to && li.contains(to)) return;
	noFocusOpenKey = null;
	if (!pinned.value && openKey.value === li.dataset.key) close();
}

/** Esc closes the open card wherever focus is (a hover card, or a pinned row after focus moved). */
function onDocumentKeydown(e: KeyboardEvent) {
	if (e.key !== "Escape" || openKey.value === null) return;
	const key = openKey.value;
	const li = root.value?.querySelector(`[data-key="${key}"]`);
	const focusInside = !!li && li.contains(document.activeElement);
	e.preventDefault();
	close();
	if (focusInside) {
		noFocusOpenKey = key;
		rowEl(key)?.focus({ preventScroll: true });
	}
}

function onDocumentClick(e: MouseEvent) {
	if (!pinned.value) return;
	const t = e.target as Node;
	const li = openKey.value ? root.value?.querySelector(`[data-key="${openKey.value}"]`) : null;
	if (li && li.contains(t)) return;
	close();
}

let inlineMql: MediaQueryList | undefined;
let fourColMql: MediaQueryList | undefined;
function onInlineChange() {
	inlineMode.value = inlineMql?.matches ?? false;
	close();
}

onMounted(() => {
	inlineMql = window.matchMedia(INLINE_MODE_QUERY);
	fourColMql = window.matchMedia(FOUR_COLUMN_QUERY);
	inlineMode.value = inlineMql.matches;
	inlineMql.addEventListener("change", onInlineChange);
	fourColMql.addEventListener("change", close);
	document.addEventListener("click", onDocumentClick);
	document.addEventListener("keydown", onDocumentKeydown);
	mounted.value = true;
});

onBeforeUnmount(() => {
	clearTimer();
	inlineMql?.removeEventListener("change", onInlineChange);
	fourColMql?.removeEventListener("change", close);
	document.removeEventListener("click", onDocumentClick);
	document.removeEventListener("keydown", onDocumentKeydown);
});
</script>

<template>
	<section v-if="data" ref="root" class="HomeFeatureList" :class="{ 'is-inline-mode': inlineMode }">
		<div class="hfl-container" @pointermove="onPointerMove">
			<h2 class="hfl-title">{{ data.title }}</h2>
			<div class="hfl-groups">
				<div v-for="(group, g) in data.groups" :key="group.name" class="hfl-group">
					<h3 class="hfl-group-name">{{ group.name }}</h3>
					<ul class="hfl-items">
						<li
							v-for="(item, i) in group.items"
							:key="item.title"
							:data-key="keyOf(g, i)"
							class="hfl-item"
							@pointerenter="onPointerEnter($event, keyOf(g, i))"
							@pointerleave="onPointerLeave($event)"
							@focusin="onFocusIn($event, keyOf(g, i))"
							@focusout="onFocusOut($event)"
						>
							<button
								type="button"
								class="hfl-row"
								:class="{ 'is-open': openKey === keyOf(g, i), 'is-pinned': pinned && openKey === keyOf(g, i) }"
								:aria-expanded="mounted ? String(openKey === keyOf(g, i)) : undefined"
								:aria-controls="`hfl-det-${keyOf(g, i)}`"
								@click="onClick(keyOf(g, i))"
							>
								<span class="hfl-icon" aria-hidden="true">{{ item.icon }}</span>
								<span class="hfl-text">{{ item.title }}</span>
								<span class="hfl-chev" aria-hidden="true">▾</span>
							</button>
							<div
								:id="`hfl-det-${keyOf(g, i)}`"
								class="hfl-det"
								:class="openKey === keyOf(g, i) ? ['is-open', `is-${side}`, { 'is-up': up }] : []"
							>
								<p>{{ item.details }}</p>
								<a
									v-if="isExternal(item.link)"
									class="hfl-link"
									:href="item.link"
									target="_blank"
									rel="noopener"
								>See the repo ↗</a>
								<a v-else class="hfl-link" :href="hrefOf(item.link)">Read the guide →</a>
							</div>
						</li>
					</ul>
				</div>
			</div>
		</div>
	</section>
</template>

<style scoped>
/* Same frame as VitePress's .VPFeatures, so the columns line up with the key cards. */
.HomeFeatureList {
	position: relative;
	padding: 0 24px;
	margin-top: 24px;
}
@media (min-width: 640px) {
	.HomeFeatureList { padding: 0 48px; }
}
@media (min-width: 960px) {
	.HomeFeatureList { padding: 0 64px; }
}
.hfl-container {
	margin: 0 auto;
	max-width: 1152px;
}
.hfl-title {
	margin: 0 8px 4px;
	font-size: 20px;
	line-height: 28px;
	font-weight: 600;
	letter-spacing: -0.01em;
	color: var(--vp-c-text-1);
}
.hfl-groups {
	display: grid;
	grid-template-columns: 1fr;
	gap: 4px 16px;
	align-items: start;
}
@media (min-width: 640px) {
	.hfl-groups { grid-template-columns: repeat(2, 1fr); }
}
@media (min-width: 960px) {
	.hfl-groups { grid-template-columns: repeat(4, 1fr); }
}
.hfl-group-name {
	margin: 10px 0 4px;
	padding: 0 10px;
	font-size: 12px;
	line-height: 16px;
	font-weight: 600;
	letter-spacing: 0.06em;
	text-transform: uppercase;
	color: var(--vp-c-text-3);
}
.hfl-items {
	list-style: none;
	margin: 0;
	padding: 0;
}
.hfl-item {
	position: relative;
}
.hfl-row {
	display: grid;
	grid-template-columns: 22px 1fr 14px;
	gap: 6px;
	align-items: start;
	width: 100%;
	padding: 6px 10px;
	border: 0;
	border-radius: 8px;
	background: transparent;
	cursor: pointer;
	text-align: left;
	font: inherit;
	font-size: 14px;
	line-height: 20px;
	font-weight: 500;
	color: var(--vp-c-text-1);
}
.hfl-row:hover {
	background: var(--vp-c-default-soft);
}
.hfl-row.is-open {
	background: var(--vp-c-brand-soft);
}
.hfl-row:focus-visible {
	outline: 2px solid var(--vp-c-brand-1);
	outline-offset: -2px;
}
.hfl-icon {
	font-size: 15px;
	line-height: 20px;
}
.hfl-chev {
	color: var(--vp-c-text-3);
	font-size: 11px;
	line-height: 20px;
	transition: transform 0.15s;
}
.hfl-row.is-open .hfl-chev {
	color: var(--vp-c-brand-1);
	transform: rotate(180deg);
}

/* Details: inline without JavaScript. custom.css hides closed ones under html.js. */
.hfl-det {
	padding: 2px 10px 10px 38px;
	font-size: 14px;
	line-height: 22px;
	font-weight: 500;
	color: var(--vp-c-text-2);
}
.hfl-det p {
	margin: 0;
}
.hfl-link {
	display: inline-block;
	margin-top: 6px;
	font-weight: 500;
	color: var(--vp-c-brand-1);
	text-decoration: none;
}
.hfl-link:hover {
	color: var(--vp-c-brand-2);
	text-decoration: underline;
}
.hfl-link:focus-visible {
	outline: 2px solid var(--vp-c-brand-1);
	outline-offset: 2px;
	border-radius: 2px;
}

/* Side card */
.hfl-det.is-open.is-right,
.hfl-det.is-open.is-left {
	position: absolute;
	z-index: 20;
	top: -6px;
	width: 340px;
	padding: 14px 16px;
	background: var(--vp-c-bg-elv);
	border: 1px solid var(--vp-c-border);
	border-radius: 10px;
	box-shadow: var(--vp-shadow-3);
}
.hfl-det.is-open.is-right {
	left: calc(100% + 8px);
}
.hfl-det.is-open.is-left {
	right: calc(100% + 8px);
}
.hfl-det.is-open.is-up {
	top: auto;
	bottom: 0;
}

@media (prefers-reduced-motion: reduce) {
	.hfl-chev { transition: none; }
}
</style>
