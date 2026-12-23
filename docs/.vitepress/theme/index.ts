import { h } from "vue";
import DefaultTheme from "vitepress/theme";
import HomeFeatureList from "./HomeFeatureList.vue";
import "./custom.css";

export default {
	extends: DefaultTheme,
	Layout: () =>
		h(DefaultTheme.Layout, null, {
			"home-features-after": () => h(HomeFeatureList),
		}),
};
