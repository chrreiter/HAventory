# Changelog

## [0.15.2](https://github.com/chrreiter/HAventory/compare/v0.15.1...v0.15.2) (2026-12-27)


### Bug Fixes

* **card:** give an export a readable name, in the Android app too ([#1128](https://github.com/chrreiter/HAventory/issues/1128)) ([7df49b6](https://github.com/chrreiter/HAventory/commit/7df49b66f1a4a0c2a2abac1baa85b3b3b1197879))


### Documentation

* **brand:** show the app on the social preview ([#1126](https://github.com/chrreiter/HAventory/issues/1126)) ([02640b2](https://github.com/chrreiter/HAventory/commit/02640b29051756541391465087fb09419b7fd2d6))
* drop the HACS leftovers and the restart after a first install ([#1130](https://github.com/chrreiter/HAventory/issues/1130)) ([8ecb070](https://github.com/chrreiter/HAventory/commit/8ecb0704a1d72fe0a39fb96c13931d24e1ae2496))

## [0.15.1](https://github.com/chrreiter/HAventory/compare/v0.15.0...v0.15.1) (2026-12-24)


### Bug Fixes

* **card:** keep check-in rows in place, and the list of field types at its field ([#1124](https://github.com/chrreiter/HAventory/issues/1124)) ([4eafbfe](https://github.com/chrreiter/HAventory/commit/4eafbfe4a991f233a69761df25ba3ce79fd6bfc3))
* **card:** keep the card's full-screen pages clear of the phone's system bars ([#1114](https://github.com/chrreiter/HAventory/issues/1114)) ([bebb8bf](https://github.com/chrreiter/HAventory/commit/bebb8bfeea20670500713b26fa9fbfa018165655))
* **card:** keep two quick changes to one item from blocking each other ([#1117](https://github.com/chrreiter/HAventory/issues/1117)) ([b0c9674](https://github.com/chrreiter/HAventory/commit/b0c9674fa4747e55392728c9bc809ce07caa487b))
* **card:** let the Android app save an export ([#1109](https://github.com/chrreiter/HAventory/issues/1109)) ([070a68a](https://github.com/chrreiter/HAventory/commit/070a68abc56116ccd6e6931776906e97bb126254)), refs [#1107](https://github.com/chrreiter/HAventory/issues/1107)
* **card:** make a category in the item form, and its first item from Organize ([#1113](https://github.com/chrreiter/HAventory/issues/1113)) ([797227e](https://github.com/chrreiter/HAventory/commit/797227e3496ccfc74b3985ebaa450f3cef740d1e))
* **card:** make a location inside a new one without searching for it ([#1110](https://github.com/chrreiter/HAventory/issues/1110)) ([d5c1325](https://github.com/chrreiter/HAventory/commit/d5c132581fb7d83c39d48e67f3256c3deba1f3d5)), refs [#1108](https://github.com/chrreiter/HAventory/issues/1108)
* **card:** open every select as the card's own list ([#1115](https://github.com/chrreiter/HAventory/issues/1115)) ([36e8b46](https://github.com/chrreiter/HAventory/commit/36e8b46f3150625016eb0bd8bea9678136619817))
* **card:** tighten the lists under Organize on a phone ([#1112](https://github.com/chrreiter/HAventory/issues/1112)) ([616de4a](https://github.com/chrreiter/HAventory/commit/616de4a746549d9be47a51e24263df515da73ff8))
* link the notifications blueprint at setup, and tell each inspection and reminder ([#1111](https://github.com/chrreiter/HAventory/issues/1111)) ([2b627d6](https://github.com/chrreiter/HAventory/commit/2b627d605fef0757eb645b20e42efa5e5a06651b))


### Documentation

* get the issue forms and the README ready for new users ([#1122](https://github.com/chrreiter/HAventory/issues/1122)) ([3de31e0](https://github.com/chrreiter/HAventory/commit/3de31e0157e5742ce107770cacbd2d520cbf55c7))
* open the README with the inventory at three screen sizes ([#1125](https://github.com/chrreiter/HAventory/issues/1125)) ([22146cc](https://github.com/chrreiter/HAventory/commit/22146cc6706d899844e919d8587ca1d29a9ae508))

## [0.15.0](https://github.com/chrreiter/HAventory/compare/v0.14.1...v0.15.0) (2026-12-23)


### Features

* add a notifications blueprint ([#1056](https://github.com/chrreiter/HAventory/issues/1056)) ([ce37b2f](https://github.com/chrreiter/HAventory/commit/ce37b2fc9afb7f6f43c3c120fdfdd228ed64ccd4))
* **card:** lend, return and edit several check-outs per item ([#1049](https://github.com/chrreiter/HAventory/issues/1049)) ([c74cb71](https://github.com/chrreiter/HAventory/commit/c74cb710d2b9daa6a0b50179485abc8512b2c708))
* check out part of an item's quantity ([#1048](https://github.com/chrreiter/HAventory/issues/1048)) ([63dcae1](https://github.com/chrreiter/HAventory/commit/63dcae1e6ea30b5844a0e752862e28d598284e79))


### Bug Fixes

* accept unquoted YAML dates in actions ([#1054](https://github.com/chrreiter/HAventory/issues/1054)) ([c0fc44d](https://github.com/chrreiter/HAventory/commit/c0fc44d5eaed878f24d202189f0e6ab6be54a4b1))
* ask before leaving the page with unsaved text ([#1078](https://github.com/chrreiter/HAventory/issues/1078)) ([a778668](https://github.com/chrreiter/HAventory/commit/a7786682a3933e19eea7a1fe00d5b9860e660053))
* ask the shopping list for enough to clear the low mark ([#1072](https://github.com/chrreiter/HAventory/issues/1072)) ([cc624ba](https://github.com/chrreiter/HAventory/commit/cc624ba497ab78d30ebab166b61b057888f8bd0c))
* **card:** do not bring a discarded form back after another page ([#1084](https://github.com/chrreiter/HAventory/issues/1084)) ([a5137a8](https://github.com/chrreiter/HAventory/commit/a5137a801e68e501d13866fb312835192ccaab1a))
* **card:** do not freeze when a large backup is chosen for import ([#1081](https://github.com/chrreiter/HAventory/issues/1081)) ([e99937a](https://github.com/chrreiter/HAventory/commit/e99937a5795f8da50b5b8392ffe385fd4fc887e9))
* **card:** do not lose a press right after typing a category or tag ([#1083](https://github.com/chrreiter/HAventory/issues/1083)) ([9392d78](https://github.com/chrreiter/HAventory/commit/9392d781e7bb5a0fd5ee666deeb25895f261efc5))
* **card:** draw every picker, select and list row from one definition ([#1039](https://github.com/chrreiter/HAventory/issues/1039)) ([fd2d004](https://github.com/chrreiter/HAventory/commit/fd2d0047a8b26301d79852122b6f2a25af1ea608))
* **card:** fix focus, Escape and form placement found in a walkthrough ([#1041](https://github.com/chrreiter/HAventory/issues/1041)) ([27672d8](https://github.com/chrreiter/HAventory/commit/27672d84032259578b90a1744a0e16a15ef002c7))
* **card:** hide the low-stock row on the detail sheet when no threshold is set ([#1033](https://github.com/chrreiter/HAventory/issues/1033)) ([d5d6cff](https://github.com/chrreiter/HAventory/commit/d5d6cffcb38b277ceaff603f5b7570976a2d4299))
* **card:** keep a double click on Save away from the row beneath ([#1087](https://github.com/chrreiter/HAventory/issues/1087)) ([4c7395c](https://github.com/chrreiter/HAventory/commit/4c7395cbec1da73355e3346b7e30b2a3fb5b5170))
* **card:** keep an open form when the connection drops or the app sleeps ([#1082](https://github.com/chrreiter/HAventory/issues/1082)) ([919d175](https://github.com/chrreiter/HAventory/commit/919d175f092b8ecb8d9f4814b4e6ebd4a61308df))
* **card:** keep the sidebar page as wide as the screen on iPhones ([#1079](https://github.com/chrreiter/HAventory/issues/1079)) ([fc332ac](https://github.com/chrreiter/HAventory/commit/fc332ac72b791a3996bcb0c7a1c33616763a6b7a))
* **card:** list only areas in use in the area filter ([#1035](https://github.com/chrreiter/HAventory/issues/1035)) ([0df7cbd](https://github.com/chrreiter/HAventory/commit/0df7cbd154fa396d8540fa12fa9360e0478ed742))
* **card:** load the next items after a delete, and close sheets with Escape ([#1106](https://github.com/chrreiter/HAventory/issues/1106)) ([d3437ed](https://github.com/chrreiter/HAventory/commit/d3437eda4a2429ec0baea378d4e420d9b2cd6bd8))
* **card:** offer existing categories when setting one on many items ([#1095](https://github.com/chrreiter/HAventory/issues/1095)) ([2561679](https://github.com/chrreiter/HAventory/commit/256167998254cef72591f839398a701485419bf4))
* **card:** pick the filter's area from a list like the location picker ([#1036](https://github.com/chrreiter/HAventory/issues/1036)) ([faa6357](https://github.com/chrreiter/HAventory/commit/faa63572f15ddf00655c4fe17afd2a48b0daeb98))
* **card:** pick the sort field from a list like the area filter ([#1040](https://github.com/chrreiter/HAventory/issues/1040)) ([aa1a5c0](https://github.com/chrreiter/HAventory/commit/aa1a5c048e38218257553bab38e8b1de9a573de7))
* **card:** put the location right after the name in the table ([#1105](https://github.com/chrreiter/HAventory/issues/1105)) ([e07d7b5](https://github.com/chrreiter/HAventory/commit/e07d7b51f1a36cdce6f9172f016fbec624fd540c))
* **card:** refuse a year typed with two digits ([#1070](https://github.com/chrreiter/HAventory/issues/1070)) ([d66c885](https://github.com/chrreiter/HAventory/commit/d66c88586b4dec2a655cb5772afee8d75ecab3ff))
* **card:** save once however often Save is pressed ([#1068](https://github.com/chrreiter/HAventory/issues/1068)) ([d526910](https://github.com/chrreiter/HAventory/commit/d5269105ba282ffcbe04033ce84adaf51750448d))
* **card:** say a refused save once, beside Save ([#1069](https://github.com/chrreiter/HAventory/issues/1069)) ([9c2ece5](https://github.com/chrreiter/HAventory/commit/9c2ece5e0b8fd95d870846618bee4178326c0a6a))
* **card:** show failures and the reminder filter ([#1053](https://github.com/chrreiter/HAventory/issues/1053)) ([001a28f](https://github.com/chrreiter/HAventory/commit/001a28f2c2f19bb4f267bc42b487cbe6e73c4832))
* **card:** show the list instead of the table on an upright phone ([#1104](https://github.com/chrreiter/HAventory/issues/1104)) ([f147a60](https://github.com/chrreiter/HAventory/commit/f147a608ca80fe3d6f1953cf0ee584f31b15d30b)), refs [#1102](https://github.com/chrreiter/HAventory/issues/1102)
* **card:** show when the check-out button does nothing ([#1086](https://github.com/chrreiter/HAventory/issues/1086)) ([bee331c](https://github.com/chrreiter/HAventory/commit/bee331c1d9a7323c45005bc8bb3220ef78851931))
* **card:** translate the remaining labels ([#1055](https://github.com/chrreiter/HAventory/issues/1055)) ([9ce8068](https://github.com/chrreiter/HAventory/commit/9ce8068b24c0df0f1a2da9e55570a874167710b5))
* find items by area, custom field value and #tag ([#1076](https://github.com/chrreiter/HAventory/issues/1076)) ([37166bb](https://github.com/chrreiter/HAventory/commit/37166bbe896cbbf39e13bcd18eb06a6fca2bcde5))
* keep one spelling for categories, tags and statuses ([#1075](https://github.com/chrreiter/HAventory/issues/1075)) ([16c4306](https://github.com/chrreiter/HAventory/commit/16c430693ae18bcd781ba5ec19a73c308186f8ff))
* keep photos when Home Assistant sets a damaged store aside ([#1067](https://github.com/chrreiter/HAventory/issues/1067)) ([bc27877](https://github.com/chrreiter/HAventory/commit/bc27877f92ff8f2907f3eb181b62104a5072afeb))
* plan an import under the write lock ([#1052](https://github.com/chrreiter/HAventory/issues/1052)) ([e7b4e42](https://github.com/chrreiter/HAventory/commit/e7b4e42b32192b60ade815e0b9398b1c335d44c8))
* put a new status last after another one was deleted ([#1085](https://github.com/chrreiter/HAventory/issues/1085)) ([c457aaa](https://github.com/chrreiter/HAventory/commit/c457aaad514eaf432d5e415469e886663c6d8cc8))
* report a change that could not be saved ([#1066](https://github.com/chrreiter/HAventory/issues/1066)) ([0b78f85](https://github.com/chrreiter/HAventory/commit/0b78f850c1cd3abeadfbdef1e8b449f757fd2b27))
* require Home Assistant 2026.12.2 ([#1051](https://github.com/chrreiter/HAventory/issues/1051)) ([a7b7e61](https://github.com/chrreiter/HAventory/commit/a7b7e61147a19fbb9eb8a11192a86f1d7145ea7f))
* say in plain words what went wrong ([#1074](https://github.com/chrreiter/HAventory/issues/1074)) ([8e926cd](https://github.com/chrreiter/HAventory/commit/8e926cd9e7f4955734de5ab20d5f0760e36c9a7b))
* say when a photo or manual does not fit on the disk ([#1080](https://github.com/chrreiter/HAventory/issues/1080)) ([a0ebb02](https://github.com/chrreiter/HAventory/commit/a0ebb026681bc47f4c19ae932bf702dbaf90b716))
* take a whole number written as 3.0 in actions ([#1073](https://github.com/chrreiter/HAventory/issues/1073)) ([e0edde3](https://github.com/chrreiter/HAventory/commit/e0edde3429b5c6c0ddb52ce527aeb8c131228822))
* undo "Mark done", and offer it for inspections ([#1077](https://github.com/chrreiter/HAventory/issues/1077)) ([3e27eb4](https://github.com/chrreiter/HAventory/commit/3e27eb48930def1a56abe0deaf78279668566d86))


### Performance Improvements

* **calendar:** build only the earliest day's events for the next event ([#1043](https://github.com/chrreiter/HAventory/issues/1043)) ([d092966](https://github.com/chrreiter/HAventory/commit/d0929661da12e2a806a846b0548a93442f0904cd))
* **card:** load the first items beside the other startup reads ([#1044](https://github.com/chrreiter/HAventory/issues/1044)) ([8eb5faf](https://github.com/chrreiter/HAventory/commit/8eb5faf7f552ee7a9fe197d107016845dfc5783b))
* **card:** minify the css and html templates in the build ([#1045](https://github.com/chrreiter/HAventory/issues/1045)) ([6491e28](https://github.com/chrreiter/HAventory/commit/6491e2839ac70d0a7cb8c76c69c3760d5e575c40))


### Documentation

* describe the Marketplace install and retake the screenshots ([#1057](https://github.com/chrreiter/HAventory/issues/1057)) ([486acef](https://github.com/chrreiter/HAventory/commit/486acef35131f9f28b5e44a31acb759fbd13b621))
* shorten the development documents ([#1058](https://github.com/chrreiter/HAventory/issues/1058)) ([00267d5](https://github.com/chrreiter/HAventory/commit/00267d5edb195fe75bae90d002e17fc22174354c))
* shorten the test skill and drop its Windows notes ([#1098](https://github.com/chrreiter/HAventory/issues/1098)) ([63363a3](https://github.com/chrreiter/HAventory/commit/63363a3e0ee8cb9395a4f33b32633a7951e30979))

## [0.14.1](https://github.com/chrreiter/HAventory/compare/v0.14.0...v0.14.1) (2026-12-20)


### Bug Fixes

* **card:** don't fade the list over an open form ([#1030](https://github.com/chrreiter/HAventory/issues/1030)) ([8a34340](https://github.com/chrreiter/HAventory/commit/8a34340832483c07fc39a5ac8e6950b960aca409)), closes [#1018](https://github.com/chrreiter/HAventory/issues/1018)
* **card:** drop rows that stop matching the filter ([#1023](https://github.com/chrreiter/HAventory/issues/1023)) ([90fcc9f](https://github.com/chrreiter/HAventory/commit/90fcc9f43993864a9a22899a3416491267662899)), closes [#1011](https://github.com/chrreiter/HAventory/issues/1011)
* **card:** give the panel's dialogs touch sizes on a phone ([#1022](https://github.com/chrreiter/HAventory/issues/1022)) ([18fa3aa](https://github.com/chrreiter/HAventory/commit/18fa3aaa478143d6f319bb9557df0beece0c4516)), closes [#1010](https://github.com/chrreiter/HAventory/issues/1010)
* **card:** keep an open form when the phone is turned ([#1020](https://github.com/chrreiter/HAventory/issues/1020)) ([e8ef6a1](https://github.com/chrreiter/HAventory/commit/e8ef6a15b729fd7a662e2a29aea534a386ceab04)), closes [#1008](https://github.com/chrreiter/HAventory/issues/1008)
* **card:** keep keyboard focus in dialogs and return it after ([#1024](https://github.com/chrreiter/HAventory/issues/1024)) ([48240c6](https://github.com/chrreiter/HAventory/commit/48240c6874194cd70fbfb6734e1eef52f20f3c92)), closes [#1012](https://github.com/chrreiter/HAventory/issues/1012)
* **card:** keep results in view beside the filter panel ([#1026](https://github.com/chrreiter/HAventory/issues/1026)) ([efed421](https://github.com/chrreiter/HAventory/commit/efed4219ba9861bba865609fc822235e20d6fe18)), closes [#1014](https://github.com/chrreiter/HAventory/issues/1014)
* **card:** open the edit form at its first field ([#1021](https://github.com/chrreiter/HAventory/issues/1021)) ([7341b4b](https://github.com/chrreiter/HAventory/commit/7341b4b7eb775c4cd165cf8c075448b028e32b47)), closes [#1009](https://github.com/chrreiter/HAventory/issues/1009)
* **card:** raise faint text and icons to readable contrast ([#1027](https://github.com/chrreiter/HAventory/issues/1027)) ([fcfa412](https://github.com/chrreiter/HAventory/commit/fcfa412c6ff73b515256edbc3449e63383f5cf44)), closes [#1015](https://github.com/chrreiter/HAventory/issues/1015)
* **card:** save an Organize rename on Enter ([#1025](https://github.com/chrreiter/HAventory/issues/1025)) ([b85cbd7](https://github.com/chrreiter/HAventory/commit/b85cbd7e187cba4efdce790e95f3dc446f985514)), closes [#1013](https://github.com/chrreiter/HAventory/issues/1013)
* **card:** stop clipping the card title ([#1029](https://github.com/chrreiter/HAventory/issues/1029)) ([4e6d25e](https://github.com/chrreiter/HAventory/commit/4e6d25ec54b1b63ef26fec3c7819c0cc16dcd6e1)), closes [#1017](https://github.com/chrreiter/HAventory/issues/1017)
* say a quantity must be a whole number ([#1028](https://github.com/chrreiter/HAventory/issues/1028)) ([36e919b](https://github.com/chrreiter/HAventory/commit/36e919beba58d1db6f3298df65019eff9fbb8e65)), closes [#1016](https://github.com/chrreiter/HAventory/issues/1016)


### Documentation

* name the bulk command as the contract does ([#1031](https://github.com/chrreiter/HAventory/issues/1031)) ([e195b5c](https://github.com/chrreiter/HAventory/commit/e195b5c134f01809561ea425baee2ee73b45f66c))

## [0.14.0](https://github.com/chrreiter/HAventory/compare/v0.13.0...v0.14.0) (2026-12-20)


### ⚠ BREAKING CHANGES

* automations calling `haventory.item_move` with `new_location_id` / `new_area_id` / `new_container_id`, or `haventory.location_update` with `new_parent_id`, must drop the `new_` prefix. WS clients other than the card must use the renamed commands.

### Bug Fixes

* align API, error and logging conventions before 1.0 ([#1000](https://github.com/chrreiter/HAventory/issues/1000)) ([b38af8d](https://github.com/chrreiter/HAventory/commit/b38af8d2abcae2a8c37a9d741a3c712d6baaa0bb))
* **card:** give each button and field role one shared definition ([#1002](https://github.com/chrreiter/HAventory/issues/1002)) ([824cc4c](https://github.com/chrreiter/HAventory/commit/824cc4c4a678556f2c89d345d166410c2dcf41b2))
* **card:** put layout, type and chrome on shared tokens ([#1003](https://github.com/chrreiter/HAventory/issues/1003)) ([4b6ff44](https://github.com/chrreiter/HAventory/commit/4b6ff445f2676447a788232d3052cba8180712e9))

## [0.13.0](https://github.com/chrreiter/HAventory/compare/v0.12.0...v0.13.0) (2026-12-19)


### Features

* optional note on a check-out, an inspection and a reminder ([#992](https://github.com/chrreiter/HAventory/issues/992)) ([c972f53](https://github.com/chrreiter/HAventory/commit/c972f5378f710e046be485dd6fa32160322643b8))


### Bug Fixes

* **card:** keep the detail sheet readable when an item has a note ([#998](https://github.com/chrreiter/HAventory/issues/998)) ([dcd7f57](https://github.com/chrreiter/HAventory/commit/dcd7f575f145fb910e2a53a3393ea5aa9814201c))
* **card:** let a location merge into an area ([ec7c279](https://github.com/chrreiter/HAventory/commit/ec7c279894073466a38546941b946e6db4c88dc4))
* **card:** list only the date facts an item uses on the detail sheet ([#991](https://github.com/chrreiter/HAventory/issues/991)) ([81b1570](https://github.com/chrreiter/HAventory/commit/81b15705f26a7dbee5d31532361369c9ac50fd16)), closes [#989](https://github.com/chrreiter/HAventory/issues/989)
* **card:** mark the items in an item's path with a box ([4f083c9](https://github.com/chrreiter/HAventory/commit/4f083c99b123b6601d673a3c6ba52030a51d4083))
* **card:** offer a first item inside and a first link on an empty item ([2a5b052](https://github.com/chrreiter/HAventory/commit/2a5b0529b6d3cb1c9b6004c50f8010bf6ccad57f))
* **card:** open the editor's check-out, inspection and reminder only when used ([fc5e5af](https://github.com/chrreiter/HAventory/commit/fc5e5af20183a2d73a41d2b0aadaa8aca5b76d91)), closes [#987](https://github.com/chrreiter/HAventory/issues/987)
* **card:** put the editor's link and put-inside offers on one aligned line ([#993](https://github.com/chrreiter/HAventory/issues/993)) ([d8a22a6](https://github.com/chrreiter/HAventory/commit/d8a22a6878d668ea2194f5807fb316583d92a702))

## [0.12.0](https://github.com/chrreiter/HAventory/compare/v0.11.0...v0.12.0) (2026-12-17)


### Features

* link related items and put items inside other items ([#971](https://github.com/chrreiter/HAventory/issues/971)) ([f675cd2](https://github.com/chrreiter/HAventory/commit/f675cd2d89bcb0e2ca5ab65ce0e8b50fb1dd5097))


### Bug Fixes

* **bulk:** check a row's version against the one its batch started from ([fabfbe5](https://github.com/chrreiter/HAventory/commit/fabfbe574130400d9538be62a7164e9457e8b9c2)), closes [#979](https://github.com/chrreiter/HAventory/issues/979)
* **card:** clear the related-item search after a pick ([61c8d23](https://github.com/chrreiter/HAventory/commit/61c8d23ca7c4b64c3be22a58a427f09cd703d300))
* **card:** do not mark a row as current for an item inside another item ([c7ac5e8](https://github.com/chrreiter/HAventory/commit/c7ac5e856542467f5f8099e3fc1eda17c8bc8105))
* **card:** keep a filtered list to the rows that match its filter ([f1c59a2](https://github.com/chrreiter/HAventory/commit/f1c59a23d190edec68c1f32b4afcf8f560349387))
* **card:** keep an item created elsewhere out of a filtered list it does not match ([e88a516](https://github.com/chrreiter/HAventory/commit/e88a516ab2b275de17121bf7769df5e92152e386)), closes [#977](https://github.com/chrreiter/HAventory/issues/977)
* **card:** move a box with what it holds in a bulk move and a location merge ([9804891](https://github.com/chrreiter/HAventory/commit/9804891d4eb1f5167b4e11d1bd4a67f14f8a7f49)), closes [#976](https://github.com/chrreiter/HAventory/issues/976)
* **card:** offer "Add item here" while the location already holds items ([#967](https://github.com/chrreiter/HAventory/issues/967)) ([#968](https://github.com/chrreiter/HAventory/issues/968)) ([27f37f3](https://github.com/chrreiter/HAventory/commit/27f37f3e09840548160d0cccf877890339eb5130))
* **card:** refresh an open item's relations when the items it shows change ([fbf4bbd](https://github.com/chrreiter/HAventory/commit/fbf4bbd422b61b56fb2818018ac8de96a5e26b57))
* **import:** count a merge that leaves an item as stored as unchanged ([5f97c44](https://github.com/chrreiter/HAventory/commit/5f97c442e4af4844b39012561d1b23b2299529a1)), closes [#978](https://github.com/chrreiter/HAventory/issues/978)
* **import:** key the refusals of a broken container chain ([b85aa2d](https://github.com/chrreiter/HAventory/commit/b85aa2d984ff2a0fe206efac536a2b41de55dde1))
* **import:** move an item's version forward when a merge changes it ([3a84dd8](https://github.com/chrreiter/HAventory/commit/3a84dd80114849f7f6a2473e63bc1a25fdad282c))
* **import:** report a placement conflict at a field the row set ([19ce0bc](https://github.com/chrreiter/HAventory/commit/19ce0bc81a9a9cf41cf5acfc7f5bb65be35f08a6))
* **import:** send a backup as an upload, not inside a WebSocket frame ([5091af6](https://github.com/chrreiter/HAventory/commit/5091af61b5af0716b4a14608d54c2800bf825227)), closes [#981](https://github.com/chrreiter/HAventory/issues/981)
* **repairs:** say when an item's containers loop instead of calling them gone ([369bcfe](https://github.com/chrreiter/HAventory/commit/369bcfee7c7ad5eb8731a24a078b1596bd86a71a))


### Performance Improvements

* **storage:** leave default-valued keys out of stored item rows ([#973](https://github.com/chrreiter/HAventory/issues/973)) ([92c150f](https://github.com/chrreiter/HAventory/commit/92c150faa6a08b6bc2d9d564562a5d20bd6c4e8f)), closes [#972](https://github.com/chrreiter/HAventory/issues/972)

## [0.11.0](https://github.com/chrreiter/HAventory/compare/v0.10.0...v0.11.0) (2026-12-16)


### Features

* **card:** add an item to an area band and bulk move into an area ([#956](https://github.com/chrreiter/HAventory/issues/956)) ([fd4d29a](https://github.com/chrreiter/HAventory/commit/fd4d29a9cac230343fc873c9e7e2317e5220b6f7))
* **card:** place an item directly in an area from the editor ([#955](https://github.com/chrreiter/HAventory/issues/955)) ([9a3c2c9](https://github.com/chrreiter/HAventory/commit/9a3c2c92b3d9ae02d87c9ae480f8c7b35e334c3f))
* place an item directly in a Home Assistant area (backend and contract) ([#954](https://github.com/chrreiter/HAventory/issues/954)) ([2593365](https://github.com/chrreiter/HAventory/commit/2593365d237ca9361ec698c179f32684870009a1))


### Bug Fixes

* **card:** create a location from the item editor at any time ([#952](https://github.com/chrreiter/HAventory/issues/952)) ([e6a569f](https://github.com/chrreiter/HAventory/commit/e6a569fa00bb650c22d33f67fcc5031e59152d2c)), closes [#951](https://github.com/chrreiter/HAventory/issues/951)
* **card:** drop "No location" beside an item's area on the desktop row ([#958](https://github.com/chrreiter/HAventory/issues/958)) ([7cfddf1](https://github.com/chrreiter/HAventory/commit/7cfddf1153180a43974d5924ee45255df4ef827b)), closes [#957](https://github.com/chrreiter/HAventory/issues/957)
* **card:** file the new item in the location Add item here was pressed for ([9006036](https://github.com/chrreiter/HAventory/commit/900603615cf2226bda448b8bf9f0202a31716444)), closes [#947](https://github.com/chrreiter/HAventory/issues/947)
* **card:** keep the phone sheets above an on-screen keyboard ([377c728](https://github.com/chrreiter/HAventory/commit/377c728328bd12d4978d7826f7656426301e36e0)), closes [#948](https://github.com/chrreiter/HAventory/issues/948)
* **card:** save a top-level location whose Home Assistant area was deleted ([#960](https://github.com/chrreiter/HAventory/issues/960)) ([a2ad59f](https://github.com/chrreiter/HAventory/commit/a2ad59ff15527c715c5e356cc2a81687c0cf77fb)), closes [#959](https://github.com/chrreiter/HAventory/issues/959)
* **card:** show the area a top-level location takes when it joins another tree ([#963](https://github.com/chrreiter/HAventory/issues/963)) ([#964](https://github.com/chrreiter/HAventory/issues/964)) ([739a0ea](https://github.com/chrreiter/HAventory/commit/739a0ea250f1feeae23a5870a07447e65cd6285c))
* drop an area stored below a tree's root on load and import ([#961](https://github.com/chrreiter/HAventory/issues/961)) ([#962](https://github.com/chrreiter/HAventory/issues/962)) ([4f92e3d](https://github.com/chrreiter/HAventory/commit/4f92e3d79573f330a1906c171c7bc8cf1adf217f))


### Documentation

* rewrite the README for someone choosing an integration, and retire the release plan ([c2fd4f1](https://github.com/chrreiter/HAventory/commit/c2fd4f1686640f562a28ab76a9f47c94bb18af26))

## [0.10.0](https://github.com/chrreiter/HAventory/compare/v0.9.8...v0.10.0) (2026-12-15)


### Bug Fixes

* **card:** keep select-all's whole list when the table scrolls while it loads ([328f98e](https://github.com/chrreiter/HAventory/commit/328f98e5dd7ef8dedebe35b042d62fe1b45b1029))
* **card:** select all only once the whole list has landed ([#927](https://github.com/chrreiter/HAventory/issues/927)) ([aea4b36](https://github.com/chrreiter/HAventory/commit/aea4b36bb4ee2897f5e3d91e85c7fb8d99b62fe5)), closes [#926](https://github.com/chrreiter/HAventory/issues/926)
* re-root a location whose parent the lossy load dropped ([#946](https://github.com/chrreiter/HAventory/issues/946)) ([3d71121](https://github.com/chrreiter/HAventory/commit/3d71121f7e29aabab6edaf1a6032dea8af5b05fd))


### Performance Improvements

* break sort ties and scan cursors on the id's integer ([#935](https://github.com/chrreiter/HAventory/issues/935)) ([650fea1](https://github.com/chrreiter/HAventory/commit/650fea175b204624caa7ad8f4e9ab55b56b7beb0)), closes [#934](https://github.com/chrreiter/HAventory/issues/934)
* build each item's saved form and search text once per record ([331dc86](https://github.com/chrreiter/HAventory/commit/331dc86d47aee6fa8a026a599400f027374e3f59))
* build item bodies from the cached saved form ([#939](https://github.com/chrreiter/HAventory/issues/939)) ([8b44a23](https://github.com/chrreiter/HAventory/commit/8b44a238fcf0bb9ca462a7350a3574c52887b857)), closes [#938](https://github.com/chrreiter/HAventory/issues/938)
* **card:** load every match for select-all in one request ([654ed5e](https://github.com/chrreiter/HAventory/commit/654ed5ef1591d69c734e5f4d1e1fd3df596ae384))
* **card:** render only the card list's rows near the viewport ([#932](https://github.com/chrreiter/HAventory/issues/932)) ([d678d27](https://github.com/chrreiter/HAventory/commit/d678d27aea4a3b4437ddafe3a00f37be2fc743db))
* **card:** render only the table rows near the viewport ([#930](https://github.com/chrreiter/HAventory/issues/930)) ([006d081](https://github.com/chrreiter/HAventory/commit/006d081277b4c9b165471669158333d506fe3794))
* fold each item's name once per record for the name sort ([#937](https://github.com/chrreiter/HAventory/issues/937)) ([711de8f](https://github.com/chrreiter/HAventory/commit/711de8fa618f451a686f4e40179febeb1dccb83f))
* keep items slotted so their memos do not slow every read ([6532a3e](https://github.com/chrreiter/HAventory/commit/6532a3e0827ee7456ad8a0b04da026c0c71b866b))
* snapshot only the record maps for a write's undo ([b0b7a85](https://github.com/chrreiter/HAventory/commit/b0b7a8577d5876d29c615cf8e6925ad5f1f99bf3))
* **storage:** stop saving each item's location_path ([#944](https://github.com/chrreiter/HAventory/issues/944)) Every item row in the store saved its location path, though the location rows already hold everything it is built from. The store now leaves it out and a load derives it from the tree, so at 10k items the file is about a third smaller and each save, the load and a location rename are faster. The API and the export carry the path as before.  An item whose location no longer exists is now named in the Repairs issue, and the Fix flow loads it without a location.  Upgrading: after the first start on this version, older HAventory builds refuse the store. Going back means restoring the Home Assistant backup taken before the upgrade. A 0.9.x build's refusal says to install 0.8.x and start it once: do not follow it. 0.8.x takes a schema-2 store as one of its own, and loads and saves every item without its location path. ([fecf0e4](https://github.com/chrreiter/HAventory/commit/fecf0e4945693fd62a3c9ece789eb220f4a3091e))
* walk the inventory once for the date counts and the calendar's next event ([cd86349](https://github.com/chrreiter/HAventory/commit/cd86349d7e969c2c605ec635311ddd09d91d63da))


### Documentation

* say a Release-As footer needs a commit that changes a file ([2f77ca5](https://github.com/chrreiter/HAventory/commit/2f77ca58c2c4297fce5b50918a3895560216ae16))

## [0.9.8](https://github.com/chrreiter/HAventory/compare/v0.9.7...v0.9.8) (2026-11-27)


### Bug Fixes

* full view table edge shades and name column width ([#909](https://github.com/chrreiter/HAventory/issues/909)) ([27c77b9](https://github.com/chrreiter/HAventory/commit/27c77b98e0a1d1c9f15b15a1599df52a697ff4df))

## [0.9.7](https://github.com/chrreiter/HAventory/compare/v0.9.6...v0.9.7) (2026-11-25)


### Bug Fixes

* **card:** fade both list ends and cast an edge shadow while rows sit past them ([#905](https://github.com/chrreiter/HAventory/issues/905)) ([3734302](https://github.com/chrreiter/HAventory/commit/3734302fe603ad063804561e2a81c6a241c045a2))

## [0.9.6](https://github.com/chrreiter/HAventory/compare/v0.9.5...v0.9.6) (2026-11-25)


### Bug Fixes

* **card:** fade the list's end while more rows sit below ([#900](https://github.com/chrreiter/HAventory/issues/900)) ([#903](https://github.com/chrreiter/HAventory/issues/903)) ([617bf08](https://github.com/chrreiter/HAventory/commit/617bf082bc566d569798bbd1c9f7434ac80b3414))
* **card:** keep phone sheet actions above the Android navigation bar ([#899](https://github.com/chrreiter/HAventory/issues/899)) ([#902](https://github.com/chrreiter/HAventory/issues/902)) ([a67577b](https://github.com/chrreiter/HAventory/commit/a67577be1b2787229c44d875c0f845c76591b7ec))
* **card:** keep the phone keyboard lowercase in label fields ([#901](https://github.com/chrreiter/HAventory/issues/901)) ([#904](https://github.com/chrreiter/HAventory/issues/904)) ([2e4f25d](https://github.com/chrreiter/HAventory/commit/2e4f25d73d53c3f7102c3db374df9e4a74912c80))


### Performance Improvements

* serve the card bundle pre-compressed ([#898](https://github.com/chrreiter/HAventory/issues/898)) ([8b787d8](https://github.com/chrreiter/HAventory/commit/8b787d8fad7cd74a5cc1878e30a6d36646ba461b))


### Documentation

* **claude:** warn that WSL can resolve npm to the Windows Node ([#896](https://github.com/chrreiter/HAventory/issues/896)) ([0dbe0d9](https://github.com/chrreiter/HAventory/commit/0dbe0d9c74ebbf0d8228ab53e2b741127e8b6934))

## [0.9.5](https://github.com/chrreiter/HAventory/compare/v0.9.4...v0.9.5) (2026-11-22)


### Bug Fixes

* bring the emptied table back to its left edge ([#883](https://github.com/chrreiter/HAventory/issues/883)) ([#885](https://github.com/chrreiter/HAventory/issues/885)) ([cb657b7](https://github.com/chrreiter/HAventory/commit/cb657b72934159639534a0140ec738c078f3f767))
* clear the form's conflict message once Re-apply lands ([#881](https://github.com/chrreiter/HAventory/issues/881)) ([#889](https://github.com/chrreiter/HAventory/issues/889)) ([bb4c1c1](https://github.com/chrreiter/HAventory/commit/bb4c1c1e217aed037eeac86198ec09dcb2e8fc25))
* draw a conflict's ways out inside the phone sheet ([#878](https://github.com/chrreiter/HAventory/issues/878)) ([#886](https://github.com/chrreiter/HAventory/issues/886)) ([5edbeb0](https://github.com/chrreiter/HAventory/commit/5edbeb01d14254af95fbec5a93a2790f554b6877))
* draw a placeholder while the card's runtime loads ([#880](https://github.com/chrreiter/HAventory/issues/880)) ([4e29894](https://github.com/chrreiter/HAventory/commit/4e298949b293cf5f0b0c518660fb2c4485156171)), closes [#876](https://github.com/chrreiter/HAventory/issues/876)
* draw the Category toggle with the editor selects' chevron ([#859](https://github.com/chrreiter/HAventory/issues/859)) ([#867](https://github.com/chrreiter/HAventory/issues/867)) ([ddd5f07](https://github.com/chrreiter/HAventory/commit/ddd5f0751b82a6b8620f0a2903554b33837b1a03))
* draw the editor selects with the card's chevron, not the browser arrow ([#846](https://github.com/chrreiter/HAventory/issues/846)) ([693833c](https://github.com/chrreiter/HAventory/commit/693833cc7040b8d04d53790f356f3f6e21acb76b))
* draw the Organize dialog's selects with the card's chevron ([#849](https://github.com/chrreiter/HAventory/issues/849)) ([#851](https://github.com/chrreiter/HAventory/issues/851)) ([16ca3af](https://github.com/chrreiter/HAventory/commit/16ca3afe721b2def2fc74bf8f2c8ff3422f2565b))
* drop two unread count fields, a redundant lock, and other review leftovers ([#834](https://github.com/chrreiter/HAventory/issues/834)) ([f8f4476](https://github.com/chrreiter/HAventory/commit/f8f44769bfa068c288cef848483cd994b98bd2c4))
* end a cut search placeholder in an ellipsis and drop "Search all 0 items" ([#848](https://github.com/chrreiter/HAventory/issues/848)) ([36f52a1](https://github.com/chrreiter/HAventory/commit/36f52a1a1f9629c501dd4586c191eaa55a9fc94b)), closes [#836](https://github.com/chrreiter/HAventory/issues/836)
* give the item editor's category list an accessible name ([0933aeb](https://github.com/chrreiter/HAventory/commit/0933aeb2d839456c0161eb9d08b7ee2d92f8d366))
* hold the loaded card to its sections cell and its masonry size ([#887](https://github.com/chrreiter/HAventory/issues/887)) ([e634a6b](https://github.com/chrreiter/HAventory/commit/e634a6bfdba25c5331a53f94c8a600dbbc397e63)), closes [#882](https://github.com/chrreiter/HAventory/issues/882)
* indent the sidebar's empty location note like the other empty lists ([#845](https://github.com/chrreiter/HAventory/issues/845)) ([764cc5b](https://github.com/chrreiter/HAventory/commit/764cc5bc88596a78d08eb2ff77b98fa7a4b4e149)), closes [#839](https://github.com/chrreiter/HAventory/issues/839)
* keep a percent sign in log context from dropping the line ([#803](https://github.com/chrreiter/HAventory/issues/803)) ([7f99be1](https://github.com/chrreiter/HAventory/commit/7f99be1a04cbbc2c2662304773ead5173d55b16e))
* keep the card at 6 rows or more in a sections view ([#890](https://github.com/chrreiter/HAventory/issues/890)) ([#891](https://github.com/chrreiter/HAventory/issues/891)) ([6e592ec](https://github.com/chrreiter/HAventory/commit/6e592ecf8360906de41cbd8e30c457f291583427))
* keep the selection bar and the Add pill readable in dark mode ([#843](https://github.com/chrreiter/HAventory/issues/843)) ([5bf8d58](https://github.com/chrreiter/HAventory/commit/5bf8d58a4a89947978a56866b60e79a77dbea376))
* keep the selection bar's subcount and Load all button at 4.5:1 ([#855](https://github.com/chrreiter/HAventory/issues/855)) ([#866](https://github.com/chrreiter/HAventory/issues/866)) ([5573d7a](https://github.com/chrreiter/HAventory/commit/5573d7af4ef9b86dac55e51995a9838507174a0d))
* line the phone filter panel up with its heading ([#860](https://github.com/chrreiter/HAventory/issues/860)) ([#868](https://github.com/chrreiter/HAventory/issues/868)) ([a39cb89](https://github.com/chrreiter/HAventory/commit/a39cb8960db84d1d88cc19e6b87f5a624f6b6cea))
* load a missing item quantity as one, and sweep small review slips ([#821](https://github.com/chrreiter/HAventory/issues/821)) ([a12fd83](https://github.com/chrreiter/HAventory/commit/a12fd834e27991c851a51c2a3017b95762d6e5d5))
* log a schema refusal once, naming the stored and the supported version ([#872](https://github.com/chrreiter/HAventory/issues/872)) ([3c425e5](https://github.com/chrreiter/HAventory/commit/3c425e5c5a09e8348f0f6d59b4967529d4363e79))
* make the phone quantity stepper smaller ([#854](https://github.com/chrreiter/HAventory/issues/854)) ([#865](https://github.com/chrreiter/HAventory/issues/865)) ([b401c2e](https://github.com/chrreiter/HAventory/commit/b401c2ed8c8ebdf69a72d27870cb4b233f2d7bd0))
* name the deleted item in a bulk delete's low-stock cleared event ([#813](https://github.com/chrreiter/HAventory/issues/813)) ([8e8d916](https://github.com/chrreiter/HAventory/commit/8e8d91630ac198d7052c3f2bb86c0c13612e9444)), closes [#812](https://github.com/chrreiter/HAventory/issues/812)
* name the import preview's conflicts, and stop claiming nothing changes ([#869](https://github.com/chrreiter/HAventory/issues/869)) ([615b81d](https://github.com/chrreiter/HAventory/commit/615b81df870282134165d556ae3c29d9be9d7e4f)), closes [#856](https://github.com/chrreiter/HAventory/issues/856)
* pin the full view table's name column at every width ([#870](https://github.com/chrreiter/HAventory/issues/870)) ([74ee5fb](https://github.com/chrreiter/HAventory/commit/74ee5fb4688c9d95841b0c1a45230db6e90845f5)), closes [#852](https://github.com/chrreiter/HAventory/issues/852)
* price the sidebar status rows against the active filter ([#847](https://github.com/chrreiter/HAventory/issues/847)) ([41e902d](https://github.com/chrreiter/HAventory/commit/41e902dca5e132bc77b78d39025ab73b57b3c724)), closes [#841](https://github.com/chrreiter/HAventory/issues/841)
* re-read the area names when live updates come back after a restart ([#842](https://github.com/chrreiter/HAventory/issues/842)) ([240e8b4](https://github.com/chrreiter/HAventory/commit/240e8b4689c9da7dd7e481f3c82fbdd30fc2b7ae)), closes [#835](https://github.com/chrreiter/HAventory/issues/835)
* say so when the card's runtime will not load, and offer a reload ([#888](https://github.com/chrreiter/HAventory/issues/888)) ([a9bc243](https://github.com/chrreiter/HAventory/commit/a9bc243549a0665e8e6084832cfe726d2c93717c)), closes [#884](https://github.com/chrreiter/HAventory/issues/884)
* say why a checked-out item cannot change quantity in the detail sheet ([#844](https://github.com/chrreiter/HAventory/issues/844)) ([0bd7d29](https://github.com/chrreiter/HAventory/commit/0bd7d2938e6bf560453c4f422f575c15db1093cb)), closes [#838](https://github.com/chrreiter/HAventory/issues/838)
* say why an open item closed when another device deleted it ([#879](https://github.com/chrreiter/HAventory/issues/879)) ([cde1bbe](https://github.com/chrreiter/HAventory/commit/cde1bbebdf6a6ee730c088bf89ad1aa13c68e1b9))
* settle the German wording, and one ellipsis rule for both languages ([#873](https://github.com/chrreiter/HAventory/issues/873)) ([172b6b9](https://github.com/chrreiter/HAventory/commit/172b6b9c2e744e041637cd4cd1f93c91f436c9e0)), closes [#862](https://github.com/chrreiter/HAventory/issues/862)
* show one Save on the phone edit sheet ([#853](https://github.com/chrreiter/HAventory/issues/853)) ([#864](https://github.com/chrreiter/HAventory/issues/864)) ([ed57d35](https://github.com/chrreiter/HAventory/commit/ed57d35a8d2f7624b34456001c73e9281e86f6f4))
* start the open form over when View latest brings a newer version ([#877](https://github.com/chrreiter/HAventory/issues/877)) ([505049c](https://github.com/chrreiter/HAventory/commit/505049c7d17611046cc0c9a900207454edcf354f))
* stop naming an English model on the HAventory device ([#858](https://github.com/chrreiter/HAventory/issues/858)) ([#871](https://github.com/chrreiter/HAventory/issues/871)) ([5e3d785](https://github.com/chrreiter/HAventory/commit/5e3d785b87c5ddbd7e4dc3b712ff450afa1fde72))
* tie the card's wire types to what the backend sends ([#816](https://github.com/chrreiter/HAventory/issues/816)) ([40d81f8](https://github.com/chrreiter/HAventory/commit/40d81f88462ee882753da50ef564290311d08218))
* undo a write whose save failed, so a later save cannot write it ([#806](https://github.com/chrreiter/HAventory/issues/806)) ([faf6de9](https://github.com/chrreiter/HAventory/commit/faf6de9b765c133960b3d0da7bf8756bfcd3322b))
* word backend refusals in the household's language and register services from async_setup ([#807](https://github.com/chrreiter/HAventory/issues/807)) ([2b4b8e0](https://github.com/chrreiter/HAventory/commit/2b4b8e05e28d2c169213d39b87f4b4c1eb55fd27))


### Performance Improvements

* do less work on the event loop for each write ([#810](https://github.com/chrreiter/HAventory/issues/810)) ([8e46fb4](https://github.com/chrreiter/HAventory/commit/8e46fb43f14c42235437f40b36f24959c1a4d0ef))
* load the card's code only on pages that show it ([#820](https://github.com/chrreiter/HAventory/issues/820)) ([388eaff](https://github.com/chrreiter/HAventory/commit/388eaff31cf278fae364c55d798dae579afe4dbe))


### Documentation

* add a rule that keeps tests few, and move the design decisions to the README ([#822](https://github.com/chrreiter/HAventory/issues/822)) ([807749c](https://github.com/chrreiter/HAventory/commit/807749c28aa915ae8f0798675111e4edba40e546))
* build the card on Linux, and name the facet keys the card leaves out ([#850](https://github.com/chrreiter/HAventory/issues/850)) ([c472c8c](https://github.com/chrreiter/HAventory/commit/c472c8cbf34f0eb9531eda5d7f922d1f5fb8e0e0))
* say a rebuild that keeps the version is not revalidated ([#861](https://github.com/chrreiter/HAventory/issues/861)) ([#863](https://github.com/chrreiter/HAventory/issues/863)) ([87db1b2](https://github.com/chrreiter/HAventory/commit/87db1b21104f5ba8b9b1efc57a28affd88818452))

## [0.9.4](https://github.com/chrreiter/HAventory/compare/v0.9.3...v0.9.4) (2026-11-12)


### Bug Fixes

* **card:** empty the search box when the search is cleared elsewhere ([#797](https://github.com/chrreiter/HAventory/issues/797)) ([4e19019](https://github.com/chrreiter/HAventory/commit/4e1901934825a637568f500a69a7a1a7d80defcb)), closes [#782](https://github.com/chrreiter/HAventory/issues/782)
* **card:** keep the list true across reconnects, refused refreshes and unloaded rows ([#789](https://github.com/chrreiter/HAventory/issues/789)) ([c36f2c6](https://github.com/chrreiter/HAventory/commit/c36f2c6a33aeabab81c755c6585a93d35e4e3911))
* **card:** speak the area twisty's label in the card's language ([#762](https://github.com/chrreiter/HAventory/issues/762)) ([fd117b2](https://github.com/chrreiter/HAventory/commit/fd117b262c4919bbfbfdbd728f176a86a3b3a47c))
* give a moved root's area up to the tree it joins ([#788](https://github.com/chrreiter/HAventory/issues/788)) ([8ba6950](https://github.com/chrreiter/HAventory/commit/8ba695052ed0fbb8419a814b8bc9c3f92b39a4e5))
* hold the location services to Home Assistant's area registry ([#787](https://github.com/chrreiter/HAventory/issues/787)) ([318ea43](https://github.com/chrreiter/HAventory/commit/318ea43b2b7c595a3ee7274188ed4633d6bd71e6))
* keep non-Latin text in search and sort normalization ([#801](https://github.com/chrreiter/HAventory/issues/801)) ([2de07ee](https://github.com/chrreiter/HAventory/commit/2de07ee9348f5419c951a8f1d1bda862b61397e9)), closes [#784](https://github.com/chrreiter/HAventory/issues/784)
* keep the files of items the corrupt-store repair dropped ([#796](https://github.com/chrreiter/HAventory/issues/796)) ([ae3f8d4](https://github.com/chrreiter/HAventory/commit/ae3f8d464d7dc93d59b467b995f2c8c4c4451b13)), closes [#783](https://github.com/chrreiter/HAventory/issues/783)
* raise the Home Assistant floor to 2026.7.0 ([#759](https://github.com/chrreiter/HAventory/issues/759)) ([076914e](https://github.com/chrreiter/HAventory/commit/076914e27ec24b1133f05bb15c3d2d4511d6f453))


### Documentation

* drop the pointer to the closed release tracker ([#799](https://github.com/chrreiter/HAventory/issues/799)) ([c10a0c2](https://github.com/chrreiter/HAventory/commit/c10a0c226509b684d632c3361571247581682cd5))
* rework the contributor docs and check the API contract against the code ([#758](https://github.com/chrreiter/HAventory/issues/758)) ([9730a98](https://github.com/chrreiter/HAventory/commit/9730a986fe6f0d01ad5b78b9a35b6e8e8b803e98))
* rework the README and the user guides for people running HAventory ([#745](https://github.com/chrreiter/HAventory/issues/745)) ([d1baf6b](https://github.com/chrreiter/HAventory/commit/d1baf6bec9932da62dcde474d4058ef2a63f70bd))

## [0.9.3](https://github.com/chrreiter/HAventory/compare/v0.9.2...v0.9.3) (2026-09-05)


### Bug Fixes

* **card:** keep the phone sheet up when its form's Cancel is pressed ([#724](https://github.com/chrreiter/HAventory/issues/724)) ([9bd5c73](https://github.com/chrreiter/HAventory/commit/9bd5c73b74a2cfe706c9c0453c33607f72f65ff1)), closes [#719](https://github.com/chrreiter/HAventory/issues/719)
* **card:** keep the status tone off the location path ([#729](https://github.com/chrreiter/HAventory/issues/729)) ([1d29cee](https://github.com/chrreiter/HAventory/commit/1d29cee235640a41bd558695c7e40b3008185262))


### Documentation

* 0.9.x at home, then 1.0.0 as the HACS release ([#727](https://github.com/chrreiter/HAventory/issues/727)) ([7c67094](https://github.com/chrreiter/HAventory/commit/7c67094a07e6a70689b577aa59d57498645e4b79))

## [0.9.2](https://github.com/chrreiter/HAventory/compare/v0.9.1...v0.9.2) (2026-09-03)


### Bug Fixes

* **card:** draw the category and tag merge targets in the card's own DOM ([#722](https://github.com/chrreiter/HAventory/issues/722)) ([196bcab](https://github.com/chrreiter/HAventory/commit/196bcab9422b570b6d6d8285a033c463e2c6becd))
* **card:** return the phone sheet to its read view when a save lands ([#721](https://github.com/chrreiter/HAventory/issues/721)) ([1a6ede2](https://github.com/chrreiter/HAventory/commit/1a6ede2d5175ef279b9a4703c84308171f70dd1a)), closes [#718](https://github.com/chrreiter/HAventory/issues/718)

## [0.9.1](https://github.com/chrreiter/HAventory/compare/v0.9.0...v0.9.1) (2026-09-03)


### Bug Fixes

* **card:** dispose the store when the card or panel leaves the page ([#716](https://github.com/chrreiter/HAventory/issues/716)) ([4864629](https://github.com/chrreiter/HAventory/commit/48646295130589b72b4788ec759fc16c08587ddf)), closes [#715](https://github.com/chrreiter/HAventory/issues/715)
* **media:** keep every attachment file when the store holds no items ([#713](https://github.com/chrreiter/HAventory/issues/713)) ([066c7be](https://github.com/chrreiter/HAventory/commit/066c7bed13c8ef1fb5a5d2ea16305392cfaf44a3))


### Documentation

* the V0.9.0 plan shipped; the validation run's results log ([#717](https://github.com/chrreiter/HAventory/issues/717)) ([79b8d1d](https://github.com/chrreiter/HAventory/commit/79b8d1d083cf69e2c7af567817997047fb7b4e0b))

## [0.9.0](https://github.com/chrreiter/HAventory/compare/v0.8.1...v0.9.0) (2026-09-02)


### Features

* **card:** a Take photo tile beside the photo picker on phones ([#705](https://github.com/chrreiter/HAventory/issues/705)) ([46209a3](https://github.com/chrreiter/HAventory/commit/46209a3924a3c9d51e9c34c38bfd5fc6ad800c95))
* **storage:** delete the schema-collapse adopter and the import-side exception ([#690](https://github.com/chrreiter/HAventory/issues/690)) ([54fe49d](https://github.com/chrreiter/HAventory/commit/54fe49d8fe4e6368ad70a2b3eed09d2af802fde2)), closes [#668](https://github.com/chrreiter/HAventory/issues/668)


### Bug Fixes

* **card:** every detail-sheet fact renders, location first ([#698](https://github.com/chrreiter/HAventory/issues/698)) ([a0313b7](https://github.com/chrreiter/HAventory/commit/a0313b79118b5ceb2866d0147c7cba8d56a90dc3)), closes [#697](https://github.com/chrreiter/HAventory/issues/697)
* **devcontainer:** a Home Assistant that survives a first run, a restart and default_config ([#707](https://github.com/chrreiter/HAventory/issues/707)) ([ef5b554](https://github.com/chrreiter/HAventory/commit/ef5b554bf46a8744f48a33be45f5db9b1b5ab402))
* tie requirements-dev.txt to uv.lock, not to independent pins ([#711](https://github.com/chrreiter/HAventory/issues/711)) ([491d8e5](https://github.com/chrreiter/HAventory/commit/491d8e5b99728a6f062031ee1ace5f7666196bc3))


### Documentation

* **card:** comments state the rule; specs state the behaviour ([#696](https://github.com/chrreiter/HAventory/issues/696)) ([115c851](https://github.com/chrreiter/HAventory/commit/115c8511c461e1b687d015bd5e12047e22755a81)), closes [#686](https://github.com/chrreiter/HAventory/issues/686)
* plain-language pass over every markdown file ([#710](https://github.com/chrreiter/HAventory/issues/710)) ([1b69f1f](https://github.com/chrreiter/HAventory/commit/1b69f1f3498c006c607fe35c798ff25fd71d30f4))
* the plan tests what ships ([#701](https://github.com/chrreiter/HAventory/issues/701)) ([a02a46a](https://github.com/chrreiter/HAventory/commit/a02a46a5eb56323323a60c7b2ce83021d332fa35))
* the V0.9.0 session plan and its implementer agent ([#688](https://github.com/chrreiter/HAventory/issues/688)) ([37d2120](https://github.com/chrreiter/HAventory/commit/37d212093824b05b299aae91664299a2419fe20d))
* what the tree says, said once ([#702](https://github.com/chrreiter/HAventory/issues/702)) ([1a474eb](https://github.com/chrreiter/HAventory/commit/1a474ebf44ee4179b8ded7264ad1d16465091ade)), closes [#687](https://github.com/chrreiter/HAventory/issues/687)

## [0.8.1](https://github.com/chrreiter/HAventory/compare/v0.8.0...v0.8.1) (2026-08-31)


### Bug Fixes

* **card:** show every editor field on a phone and add a clear button for the inspection date ([#682](https://github.com/chrreiter/HAventory/issues/682)) ([d7dd726](https://github.com/chrreiter/HAventory/commit/d7dd7266d46b558f7191460ba2990e73a70fa90d))

## [0.8.0](https://github.com/chrreiter/HAventory/compare/v0.7.1...v0.8.0) (2026-08-31)


### Features

* **card:** the built-in statuses in the reader's language ([#648](https://github.com/chrreiter/HAventory/issues/648)) ([94025f4](https://github.com/chrreiter/HAventory/commit/94025f48e1960a63257eed4cb100a9f5d9149c96))
* **card:** the filter panel shows the most-used tags and categories first ([#677](https://github.com/chrreiter/HAventory/issues/677)) ([a937439](https://github.com/chrreiter/HAventory/commit/a937439f80ed9299f79918a5da75c8b280315608)), closes [#660](https://github.com/chrreiter/HAventory/issues/660)
* **storage:** collapse the schema to v1 with a one-release adopter ([#669](https://github.com/chrreiter/HAventory/issues/669)) ([24f89e3](https://github.com/chrreiter/HAventory/commit/24f89e311b770a57c657b67e40b843be69c0c165))


### Bug Fixes

* **card:** accessible names and the conflict banner through the catalog ([#647](https://github.com/chrreiter/HAventory/issues/647)) ([1e2ae93](https://github.com/chrreiter/HAventory/commit/1e2ae93f98ac9141658c8044dd89705b0bd2360e))
* **card:** cancelling a value delete no longer drops keyboard focus to body ([#680](https://github.com/chrreiter/HAventory/issues/680)) ([883985d](https://github.com/chrreiter/HAventory/commit/883985d079dec8441cd89a92e2e2a589c47a9bdf)), closes [#678](https://github.com/chrreiter/HAventory/issues/678)
* **card:** cancelling a value-tab delete confirmation keeps Organize open ([#675](https://github.com/chrreiter/HAventory/issues/675)) ([8f30511](https://github.com/chrreiter/HAventory/commit/8f3051198cc2e9b61b068e3c7aa2cdf42bfe26ef)), closes [#661](https://github.com/chrreiter/HAventory/issues/661)
* **card:** the item editor saves only the fields the edit changed ([#662](https://github.com/chrreiter/HAventory/issues/662)) ([1c51b6f](https://github.com/chrreiter/HAventory/commit/1c51b6fdca9cab532a2395ef5caf0bab11301a06)), closes [#659](https://github.com/chrreiter/HAventory/issues/659)
* **card:** the tree row's actions join the tab order; the count leaves it ([#676](https://github.com/chrreiter/HAventory/issues/676)) ([1fe93aa](https://github.com/chrreiter/HAventory/commit/1fe93aac537c73d2d79adf5a639a34b4882f8411)), closes [#663](https://github.com/chrreiter/HAventory/issues/663)
* **i18n:** the German wording corrections ([#671](https://github.com/chrreiter/HAventory/issues/671)) ([b4c61c9](https://github.com/chrreiter/HAventory/commit/b4c61c9b38625d75fd8166cda35d1093981170e9))
* **media:** remove an item's attachment directory once its last file is gone ([#630](https://github.com/chrreiter/HAventory/issues/630)) ([4a22bf4](https://github.com/chrreiter/HAventory/commit/4a22bf41613600e11f8c1ab82275f1e0abf85417)), closes [#333](https://github.com/chrreiter/HAventory/issues/333)
* **models:** a degenerate area filter is refused, never ignored ([#673](https://github.com/chrreiter/HAventory/issues/673)) ([7c1a5ac](https://github.com/chrreiter/HAventory/commit/7c1a5ac7afaa6c22157a6bd1ccabe9ea290cb80f)), closes [#649](https://github.com/chrreiter/HAventory/issues/649)
* **models:** a filter's tags_any and tags_all are lists of strings ([f1f6d9b](https://github.com/chrreiter/HAventory/commit/f1f6d9b328675864f5c11ee08de4d047b04a6fd8))
* **repository:** search finds a mid-word match even when another item's word starts with the query ([#623](https://github.com/chrreiter/HAventory/issues/623)) ([ef0924c](https://github.com/chrreiter/HAventory/commit/ef0924cb182b75576b74bf4fbac9df0c4da0fb51))
* **services:** an item_update carrying a location announces the move ([53725d6](https://github.com/chrreiter/HAventory/commit/53725d628a07a642e8d0f806fe7415df3b15d2d2))
* **services:** one selector per field, and an example on every one ([53725d6](https://github.com/chrreiter/HAventory/commit/53725d628a07a642e8d0f806fe7415df3b15d2d2))
* **ws:** a bulk delete frees the item's attachment files at once ([06592f5](https://github.com/chrreiter/HAventory/commit/06592f5e679800f61be9f9a1d440a343061cac3d))
* **ws:** answer a refused quantity the same way from the command and from a bulk row ([06592f5](https://github.com/chrreiter/HAventory/commit/06592f5e679800f61be9f9a1d440a343061cac3d))
* **ws:** haventory/subscribe refuses a location id that is not a string ([f1f6d9b](https://github.com/chrreiter/HAventory/commit/f1f6d9b328675864f5c11ee08de4d047b04a6fd8))


### Documentation

* add the V0.8.0 session plan ([#570](https://github.com/chrreiter/HAventory/issues/570)) ([324f1dc](https://github.com/chrreiter/HAventory/commit/324f1dca3df4ed9557d7234e7a5415f2d86ee638))
* **card:** comments that state the rule, not the measurement ([#634](https://github.com/chrreiter/HAventory/issues/634)) ([5469995](https://github.com/chrreiter/HAventory/commit/5469995507fd2735ce3f867adc11506191b200b9))
* correct outdated claims and simplify wording in user-facing docs ([#681](https://github.com/chrreiter/HAventory/issues/681)) ([61f536d](https://github.com/chrreiter/HAventory/commit/61f536d245b98fe0c36d98f27fa5368c7177b73e))
* one home per fact; scripts nothing calls ([#667](https://github.com/chrreiter/HAventory/issues/667)) ([2aaf7a3](https://github.com/chrreiter/HAventory/commit/2aaf7a31dce30dca05575149a7dbf3a35d0bbc13))
* **readme:** the Release badge counts pre-releases ([#672](https://github.com/chrreiter/HAventory/issues/672)) ([fdc4c66](https://github.com/chrreiter/HAventory/commit/fdc4c66cd602f458c109325049b7082555ce8c30))
* the status vocabulary is the household's; triggers are `trigger:` ([#666](https://github.com/chrreiter/HAventory/issues/666)) ([815986d](https://github.com/chrreiter/HAventory/commit/815986d64e539c217aa66d3f5c29018f34d66600))
* the V0.8.0 plan shipped; delete the plan and its implementer agent ([#679](https://github.com/chrreiter/HAventory/issues/679)) ([9b1d1d5](https://github.com/chrreiter/HAventory/commit/9b1d1d5cb18220baab5dd6eda1ba88ca3293eb1b))

## [0.7.1](https://github.com/chrreiter/HAventory/compare/v0.7.0...v0.7.1) (2026-08-23)


### Bug Fixes

* **backend:** log a healthy empty store at DEBUG, not WARNING ([#601](https://github.com/chrreiter/HAventory/issues/601)) ([7e41760](https://github.com/chrreiter/HAventory/commit/7e417605e2c9522cc2b21576bee414a57363b905))
* **card:** drop the phone row's area pill whole instead of slicing it ([#614](https://github.com/chrreiter/HAventory/issues/614)) ([135b96a](https://github.com/chrreiter/HAventory/commit/135b96a617918a44d8afeb6a2ba2bf42a0efe403)), closes [#608](https://github.com/chrreiter/HAventory/issues/608)
* **card:** give a picture whose file is gone the missing state ([#606](https://github.com/chrreiter/HAventory/issues/606)) ([5e73841](https://github.com/chrreiter/HAventory/commit/5e738415bd32eee7f894e5a3df10a51b352f2b88))
* **card:** hold the panel heading whole and clear the app bar's dead spacers ([#611](https://github.com/chrreiter/HAventory/issues/611)) ([e9704e4](https://github.com/chrreiter/HAventory/commit/e9704e476d23b1b035ee182593e0ba269fa34b48))
* **card:** keep a phone-width panel row one line high whatever the path's depth ([#604](https://github.com/chrreiter/HAventory/issues/604)) ([a84bb41](https://github.com/chrreiter/HAventory/commit/a84bb417c038316d0c8bf10d86c3e6adba1f6b06))
* **card:** keep the panel's app bar on one row down to the narrow layout ([#605](https://github.com/chrreiter/HAventory/issues/605)) ([95e79d7](https://github.com/chrreiter/HAventory/commit/95e79d72ba551e7a33b1ddc8aa22e6c0979ceef5))
* **card:** show the import preview's missing-attachment caveat ([#602](https://github.com/chrreiter/HAventory/issues/602)) ([e392dd4](https://github.com/chrreiter/HAventory/commit/e392dd4dcf6105ecf2d65a11536a38ab25b7dff7)), closes [#597](https://github.com/chrreiter/HAventory/issues/597)
* **media:** keep a picture's transparency in its row tile ([#603](https://github.com/chrreiter/HAventory/issues/603)) ([fef5b09](https://github.com/chrreiter/HAventory/commit/fef5b09d93ec1659ce6a92bc0e4f49dd6716fb6b))
* **media:** name a row tile for the encoder generation that wrote it ([#612](https://github.com/chrreiter/HAventory/issues/612)) ([ed2a667](https://github.com/chrreiter/HAventory/commit/ed2a6674fd0b21ecfda3ec155a9f83f17f417695)), closes [#609](https://github.com/chrreiter/HAventory/issues/609)

## [0.7.0](https://github.com/chrreiter/HAventory/compare/v0.6.0...v0.7.0) (2026-08-23)


### Features

* **brand:** ship icons and logos inside the integration ([#502](https://github.com/chrreiter/HAventory/issues/502)) ([f84d04b](https://github.com/chrreiter/HAventory/commit/f84d04b9181c7b833c952fa23002ba958832eeb0))
* **card:** make an item's and a location's id readable and copyable ([#580](https://github.com/chrreiter/HAventory/issues/580)) ([06c9b0d](https://github.com/chrreiter/HAventory/commit/06c9b0d14a675a9f1233cbbe14c9c939dd9e0978))
* **card:** show the row thumbnail in the full view and the sidebar panel ([#534](https://github.com/chrreiter/HAventory/issues/534)) ([456b6dc](https://github.com/chrreiter/HAventory/commit/456b6dca0960bc811f2f9a11e9dc98114146ece6)), closes [#490](https://github.com/chrreiter/HAventory/issues/490)
* **counts:** a checked-out due count, and an inspection pill that means due ([#511](https://github.com/chrreiter/HAventory/issues/511)) ([713f37e](https://github.com/chrreiter/HAventory/commit/713f37e367a5e0ea35b33a14d756e605e07ff3d1))
* **i18n:** translate the card components (1/2) ([#538](https://github.com/chrreiter/HAventory/issues/538)) ([7844c0d](https://github.com/chrreiter/HAventory/commit/7844c0df98fb9001328c2c06c73bf7c122520015)), closes [#190](https://github.com/chrreiter/HAventory/issues/190)
* **i18n:** translate the card components (2/2) ([#539](https://github.com/chrreiter/HAventory/issues/539)) ([f1461df](https://github.com/chrreiter/HAventory/commit/f1461df756da304563dca6aadc4af22a23cdfbd2)), closes [#190](https://github.com/chrreiter/HAventory/issues/190)
* **i18n:** translation mechanism, German backend translations and the shared copy modules ([#537](https://github.com/chrreiter/HAventory/issues/537)) ([e4a75af](https://github.com/chrreiter/HAventory/commit/e4a75af627de6ca2b69ab3240a91f7aa9bca2bed)), closes [#190](https://github.com/chrreiter/HAventory/issues/190)
* **sensor:** checked-out, locations and inspection-due counts ([#504](https://github.com/chrreiter/HAventory/issues/504)) ([5c22c83](https://github.com/chrreiter/HAventory/commit/5c22c83b59a7dfd431bbef148e48fa3e43d56e9d)), closes [#493](https://github.com/chrreiter/HAventory/issues/493)
* **sensor:** name the four counts so an automation reads unambiguously ([#492](https://github.com/chrreiter/HAventory/issues/492)) ([aba8f8b](https://github.com/chrreiter/HAventory/commit/aba8f8b41f75df7212b1e28dee8732f1faeae65f))
* **services:** give every service field a name and a description ([#593](https://github.com/chrreiter/HAventory/issues/593)) ([c7c469a](https://github.com/chrreiter/HAventory/commit/c7c469a6de61f0690910dd1fc2018f30240c9f75))


### Bug Fixes

* **backend:** measure every date against the instance's own day ([#579](https://github.com/chrreiter/HAventory/issues/579)) ([9e269db](https://github.com/chrreiter/HAventory/commit/9e269dbdb2d4060694d49cdea1adbe102ffc16ac))
* **calendar:** write event summaries in the server language ([#572](https://github.com/chrreiter/HAventory/issues/572)) ([198b05e](https://github.com/chrreiter/HAventory/commit/198b05e7324022035d3f7c1ed004a4fe8064b1e4)), closes [#562](https://github.com/chrreiter/HAventory/issues/562)
* **card:** cap the filter panel's label chips behind More… ([#585](https://github.com/chrreiter/HAventory/issues/585)) ([f281cd2](https://github.com/chrreiter/HAventory/commit/f281cd2ea6b319e3d766c2fa9b5f97892e97b32d))
* **card:** give each sidebar facet list one tab stop and an arrow layer ([#578](https://github.com/chrreiter/HAventory/issues/578)) ([6fe7d8e](https://github.com/chrreiter/HAventory/commit/6fe7d8e334f8567edc3015875fb33569d0019729)), closes [#574](https://github.com/chrreiter/HAventory/issues/574)
* **card:** give the locations tree one tab stop and an arrow layer ([#575](https://github.com/chrreiter/HAventory/issues/575)) ([31dd109](https://github.com/chrreiter/HAventory/commit/31dd1099a92daeca8105f19fcbb0e4721a21f40d)), closes [#559](https://github.com/chrreiter/HAventory/issues/559)
* **card:** keep the detail sheet's action pair on one line in German ([#586](https://github.com/chrreiter/HAventory/issues/586)) ([5c99551](https://github.com/chrreiter/HAventory/commit/5c9955122b0a7039e2047e39099fa62dad41f3db))
* **card:** keep the filtered total honest when an event inserts a row ([#554](https://github.com/chrreiter/HAventory/issues/554)) ([b878bfe](https://github.com/chrreiter/HAventory/commit/b878bfe837d005e5fd3d2bbabc061478daa209e5)), closes [#505](https://github.com/chrreiter/HAventory/issues/505)
* **card:** keep the full view's phone-width bars whole in German ([#561](https://github.com/chrreiter/HAventory/issues/561)) ([34297f9](https://github.com/chrreiter/HAventory/commit/34297f90e9aeb0e79afdd01e5801d8ee05c6bb91))
* **card:** keep the location tree's tally whole when an area name is long ([#533](https://github.com/chrreiter/HAventory/issues/533)) ([730e52f](https://github.com/chrreiter/HAventory/commit/730e52fdfd5f6426f07833e72d28881c164e6f55)), closes [#426](https://github.com/chrreiter/HAventory/issues/426)
* **card:** keep the panel's phone filter footer and toolbar one row each ([#587](https://github.com/chrreiter/HAventory/issues/587)) ([8d60d80](https://github.com/chrreiter/HAventory/commit/8d60d8061067622c00d836ca351f8cbd44cb4e89)), closes [#582](https://github.com/chrreiter/HAventory/issues/582)
* **card:** keep the phone editor's action row on one line in German ([#573](https://github.com/chrreiter/HAventory/issues/573)) ([583ea1d](https://github.com/chrreiter/HAventory/commit/583ea1de9529ad8bd4e15ea3b4f14908773e6735)), closes [#560](https://github.com/chrreiter/HAventory/issues/560)
* **card:** one tone for a date that has passed ([#553](https://github.com/chrreiter/HAventory/issues/553)) ([ce28c86](https://github.com/chrreiter/HAventory/commit/ce28c86560846968fc4815120330aec6eec37036)), closes [#498](https://github.com/chrreiter/HAventory/issues/498)
* **card:** say Overdue on the table row, not Checked out ([#552](https://github.com/chrreiter/HAventory/issues/552)) ([6a92614](https://github.com/chrreiter/HAventory/commit/6a92614e2cf1b3b2e597aca0e100f1b9d4b199c7)), closes [#499](https://github.com/chrreiter/HAventory/issues/499)
* free an item's attachment files on every delete surface ([#592](https://github.com/chrreiter/HAventory/issues/592)) ([52fae71](https://github.com/chrreiter/HAventory/commit/52fae71c61d748b7335b13d65fd8a8433032ff10))
* **logging:** put the context a bug report needs into the message text ([#510](https://github.com/chrreiter/HAventory/issues/510)) ([44ad859](https://github.com/chrreiter/HAventory/commit/44ad859bdb9f987d8f516fb3f7ccdde05ab2b073)), closes [#430](https://github.com/chrreiter/HAventory/issues/430)
* name the date field that was refused ([#590](https://github.com/chrreiter/HAventory/issues/590)) ([e286b48](https://github.com/chrreiter/HAventory/commit/e286b489e5eb03d3969c2cf37ce61f06b536dc42)), closes [#566](https://github.com/chrreiter/HAventory/issues/566)
* **panel:** keep an open `/haventory` page across a reload ([#550](https://github.com/chrreiter/HAventory/issues/550)) ([20e484b](https://github.com/chrreiter/HAventory/commit/20e484b12a0f19221371dce1534f508df5601c30)), closes [#507](https://github.com/chrreiter/HAventory/issues/507)
* refuse a tags value that is not a list of strings ([#591](https://github.com/chrreiter/HAventory/issues/591)) ([2517a9b](https://github.com/chrreiter/HAventory/commit/2517a9be98d82086d03fc477728d400125711924)), closes [#567](https://github.com/chrreiter/HAventory/issues/567)
* roll the counts and the card over at the instance's midnight ([#588](https://github.com/chrreiter/HAventory/issues/588)) ([c322683](https://github.com/chrreiter/HAventory/commit/c3226833d431959ec6c584fcd35455b2a804e3f1))
* **services:** broadcast service mutations to WebSocket subscribers ([#506](https://github.com/chrreiter/HAventory/issues/506)) ([10115fc](https://github.com/chrreiter/HAventory/commit/10115fcd0195d3ee4fe05824fc632e32b1c02b36)), closes [#450](https://github.com/chrreiter/HAventory/issues/450)
* **skills:** give the restart layer a budget that outlasts a post-kill boot ([#557](https://github.com/chrreiter/HAventory/issues/557)) ([ed44f2e](https://github.com/chrreiter/HAventory/commit/ed44f2e1c5bb063b71aa89f8417d5544635cc17b))
* **skills:** make stress.py honour the worktree's .env and name its target ([#524](https://github.com/chrreiter/HAventory/issues/524)) ([0a6e902](https://github.com/chrreiter/HAventory/commit/0a6e902e9ec5652097cb400e22e9ad3bfe70211b)), closes [#432](https://github.com/chrreiter/HAventory/issues/432)
* **skills:** submit the 0.7.0 options form whole, and only put the rate-limit knobs in their own section ([#556](https://github.com/chrreiter/HAventory/issues/556)) ([874758c](https://github.com/chrreiter/HAventory/commit/874758c33e0229a32c843f9b6b4b6c82f813c217))
* **storage:** count a stored row with no name as unreadable ([#501](https://github.com/chrreiter/HAventory/issues/501)) ([9d54bb3](https://github.com/chrreiter/HAventory/commit/9d54bb329c0a652b4baa3e606da8a6db5cb7323c)), closes [#466](https://github.com/chrreiter/HAventory/issues/466)
* **todo:** stop logging an ERROR for a start listener that has already fired ([#551](https://github.com/chrreiter/HAventory/issues/551)) ([3c1a2be](https://github.com/chrreiter/HAventory/commit/3c1a2be0a7a724ca3fae5a2f6d01dcf87ec559c4)), closes [#508](https://github.com/chrreiter/HAventory/issues/508)


### Performance Improvements

* **media:** serve row thumbnails instead of the stored picture ([#576](https://github.com/chrreiter/HAventory/issues/576)) ([268fc02](https://github.com/chrreiter/HAventory/commit/268fc02fdbea0b2b808c90c6d6ce40ed3b741986)), closes [#563](https://github.com/chrreiter/HAventory/issues/563)


### Documentation

* add [#493](https://github.com/chrreiter/HAventory/issues/493) (three more sensors) to S2 and run every session on Opus 5 ([#494](https://github.com/chrreiter/HAventory/issues/494)) ([af8a68d](https://github.com/chrreiter/HAventory/commit/af8a68d87752f40150c845acaea29c28aea7cacc))
* add the V0.7.0 fixup session plan ([#571](https://github.com/chrreiter/HAventory/issues/571)) ([6b260cf](https://github.com/chrreiter/HAventory/commit/6b260cf4df4781e606f1e7045138d835402af560))
* add the V0.7.0 session plan and retire the V0.6.0 one ([#489](https://github.com/chrreiter/HAventory/issues/489)) ([1b7d854](https://github.com/chrreiter/HAventory/commit/1b7d854bf1135081e97e96b01ebcab2d4771466a))
* **brand:** say what HAventory does now on its social preview ([#503](https://github.com/chrreiter/HAventory/issues/503)) ([c0e8b77](https://github.com/chrreiter/HAventory/commit/c0e8b7717cd9ad46b139722fbf3bc5f44ea1c520))
* one declared floor, and a guard against a second README version ([#513](https://github.com/chrreiter/HAventory/issues/513)) ([16aad36](https://github.com/chrreiter/HAventory/commit/16aad36fa75e5ff622a765e2b09cef2a0e367a0b)), closes [#235](https://github.com/chrreiter/HAventory/issues/235)
* plan the V0.7.0 items filed after the plan, and keep the Fable sweep last ([#545](https://github.com/chrreiter/HAventory/issues/545)) ([6c3b4e8](https://github.com/chrreiter/HAventory/commit/6c3b4e87bf325c42742007fabc3c8aa0f76f0e0b))
* purge development residue and trim CLAUDE.md ([#543](https://github.com/chrreiter/HAventory/issues/543)) ([068af8f](https://github.com/chrreiter/HAventory/commit/068af8f2bdaba48ca62f0e115603b34115f2ee03)), closes [#216](https://github.com/chrreiter/HAventory/issues/216)
* state the invalid_format / validation_error split as a rule; count the sortable fields right ([#541](https://github.com/chrreiter/HAventory/issues/541)) ([3e8c79f](https://github.com/chrreiter/HAventory/commit/3e8c79f178a05fd4d4113676bbb2588ab25fe1c6)), closes [#441](https://github.com/chrreiter/HAventory/issues/441)
* user-first README with screenshots ([#547](https://github.com/chrreiter/HAventory/issues/547)) ([f4e1b74](https://github.com/chrreiter/HAventory/commit/f4e1b74294be361cfcc9b3f27cd31ce6ef75ae18))

## [0.6.0](https://github.com/chrreiter/HAventory/compare/v0.5.0...v0.6.0) (2026-08-15)


### Features

* **calendar:** project due and inspection dates ([#452](https://github.com/chrreiter/HAventory/issues/452)) ([cd5a35a](https://github.com/chrreiter/HAventory/commit/cd5a35a00ebeb580a8a746ce7e1c4bf4b7270923))
* **diagnostics:** entry diagnostics, repairs issues and a guarded lossy load ([#454](https://github.com/chrreiter/HAventory/issues/454)) ([71e494c](https://github.com/chrreiter/HAventory/commit/71e494c77861f928834bafe776174f559a4f1304)), closes [#225](https://github.com/chrreiter/HAventory/issues/225)
* **reminders:** read a reminder in the card, and mark one done ([#487](https://github.com/chrreiter/HAventory/issues/487)) ([2235d39](https://github.com/chrreiter/HAventory/commit/2235d39fd0fdd7e7f30bc3a3dbef5b6dcfcecea0)), closes [#478](https://github.com/chrreiter/HAventory/issues/478)
* **reminders:** recurring reminders on items ([#453](https://github.com/chrreiter/HAventory/issues/453)) ([986b0bf](https://github.com/chrreiter/HAventory/commit/986b0bfa0892fbfa54b8c33b173545b40459ddab))
* **reminders:** store the series anchor so a bump keeps its day of month ([#476](https://github.com/chrreiter/HAventory/issues/476)) ([1056d88](https://github.com/chrreiter/HAventory/commit/1056d88c710e7341aa384cfa1fc7db8afe9a7b14)), closes [#460](https://github.com/chrreiter/HAventory/issues/460)
* **sensor:** four inventory sensors and bus events for automations ([#449](https://github.com/chrreiter/HAventory/issues/449)) ([e17bc64](https://github.com/chrreiter/HAventory/commit/e17bc64b805461f966ed721348eced7346a8a1e3))
* **services:** return response data from every service ([#448](https://github.com/chrreiter/HAventory/issues/448)) ([684e591](https://github.com/chrreiter/HAventory/commit/684e591a1723927a799e2a0d681a2756299242aa)), closes [#219](https://github.com/chrreiter/HAventory/issues/219)
* **services:** set, clear and bump reminders from an automation ([#473](https://github.com/chrreiter/HAventory/issues/473)) ([897ff1e](https://github.com/chrreiter/HAventory/commit/897ff1eaac3ede8f012c21976f5be3602ade32cf)), closes [#464](https://github.com/chrreiter/HAventory/issues/464) [#467](https://github.com/chrreiter/HAventory/issues/467)
* **todo:** mirror low-stock items onto a chosen to-do list ([#451](https://github.com/chrreiter/HAventory/issues/451)) ([c89ee82](https://github.com/chrreiter/HAventory/commit/c89ee82099873b1f98a9aed58d86fc06b09dd972)), closes [#232](https://github.com/chrreiter/HAventory/issues/232)


### Bug Fixes

* **diagnostics:** keep the household's own vocabulary out of the download ([#475](https://github.com/chrreiter/HAventory/issues/475)) ([c3916f6](https://github.com/chrreiter/HAventory/commit/c3916f672a0f9f2d7c002d7774ce46003b2088e2)), closes [#465](https://github.com/chrreiter/HAventory/issues/465)
* **events:** announce a status reassignment and repaint after a location rename ([#471](https://github.com/chrreiter/HAventory/issues/471)) ([31b897f](https://github.com/chrreiter/HAventory/commit/31b897fe9b9c4a4841a47741dce2d97c96fe09f5)), closes [#462](https://github.com/chrreiter/HAventory/issues/462) [#463](https://github.com/chrreiter/HAventory/issues/463)
* **import:** validate reminder and inspection dates, and keep the calendar up on one it cannot read ([#470](https://github.com/chrreiter/HAventory/issues/470)) ([4f3d26c](https://github.com/chrreiter/HAventory/commit/4f3d26cfe0269bb0a5ae098c9f44b9f088a26daa)), closes [#458](https://github.com/chrreiter/HAventory/issues/458)
* **reminders:** count a bump from the local day the calendar runs on ([#472](https://github.com/chrreiter/HAventory/issues/472)) ([f4a3a48](https://github.com/chrreiter/HAventory/commit/f4a3a48256129a1f6c51dba5cc88628c1ba7665a)), closes [#461](https://github.com/chrreiter/HAventory/issues/461)
* **reminders:** stop an ordinary save re-anchoring a month-end series ([#484](https://github.com/chrreiter/HAventory/issues/484)) ([122f266](https://github.com/chrreiter/HAventory/commit/122f266ced6d60157673665820f428ac5db57efc)), closes [#477](https://github.com/chrreiter/HAventory/issues/477)
* resolve the five v0.5.0 review bugs staged for v0.6.0 ([#444](https://github.com/chrreiter/HAventory/issues/444)) ([1459cc6](https://github.com/chrreiter/HAventory/commit/1459cc68cd65b9a13e4921263022b21dea8bdd59))
* **scripts:** answer the config flow with the defaults its schema offers ([#446](https://github.com/chrreiter/HAventory/issues/446)) ([1787922](https://github.com/chrreiter/HAventory/commit/1787922efaa87340ca841fc15fc0ba7ed1990e99)), closes [#431](https://github.com/chrreiter/HAventory/issues/431)
* **storage:** spend the lossy-load opt-in on every load and make the repair stick ([#469](https://github.com/chrreiter/HAventory/issues/469)) ([86f49b0](https://github.com/chrreiter/HAventory/commit/86f49b027c63a6ff2d7f863c65f466e0121ff8b8))
* **todo:** stop a list that cannot delete collecting one orphan line per crossing ([#474](https://github.com/chrreiter/HAventory/issues/474)) ([62dfe27](https://github.com/chrreiter/HAventory/commit/62dfe27e58f1bccbf4d90d91cef4d58c66790d57)), closes [#459](https://github.com/chrreiter/HAventory/issues/459)


### Documentation

* **dev:** add the V0.6.0 concept and session plan ([#447](https://github.com/chrreiter/HAventory/issues/447)) ([7594b1a](https://github.com/chrreiter/HAventory/commit/7594b1a073e2fe57ad32e65cb310aa63a0509fb6))
* **dev:** record what the tree adds to S5's collapse brief ([#468](https://github.com/chrreiter/HAventory/issues/468)) ([bb9d474](https://github.com/chrreiter/HAventory/commit/bb9d474ecddea14c1a7ff642578a08091f8e20c8))
* fix two comments that no longer describe their code ([#483](https://github.com/chrreiter/HAventory/issues/483)) ([3ea1f86](https://github.com/chrreiter/HAventory/commit/3ea1f86017652729d1073ced88e5782ac1057d59)), closes [#481](https://github.com/chrreiter/HAventory/issues/481)
* make the known-limitations tracking sentence true ([#486](https://github.com/chrreiter/HAventory/issues/486)) ([ae0ccb4](https://github.com/chrreiter/HAventory/commit/ae0ccb4a472586c641e8ad9b094052db53092e18)), closes [#479](https://github.com/chrreiter/HAventory/issues/479)

## [0.5.0](https://github.com/chrreiter/HAventory/compare/v0.4.3...v0.5.0) (2026-08-13)


### Features

* **config:** offer the quick-filter pills in the options flow ([#416](https://github.com/chrreiter/HAventory/issues/416)) ([bf681bd](https://github.com/chrreiter/HAventory/commit/bf681bda901252df27663375b03d876c4d3056e5))
* **import:** warn when an incoming name collides with another id ([#417](https://github.com/chrreiter/HAventory/issues/417)) ([3efdad6](https://github.com/chrreiter/HAventory/commit/3efdad6f34bb49093a3e006e77615b92cef6152e))
* **status:** accept a hex colour beside the ten tokens ([#418](https://github.com/chrreiter/HAventory/issues/418)) ([31e9286](https://github.com/chrreiter/HAventory/commit/31e9286af05a2f0dfd46be05533be800277e715a))
* **ws:** filter subscriptions by area ([#414](https://github.com/chrreiter/HAventory/issues/414)) ([c698886](https://github.com/chrreiter/HAventory/commit/c698886885e4649ea4f8cb65a04af0d1bf8bf119)), closes [#194](https://github.com/chrreiter/HAventory/issues/194)
* **ws:** multi-select categories and locations in filters ([#423](https://github.com/chrreiter/HAventory/issues/423)) ([f4f0cfb](https://github.com/chrreiter/HAventory/commit/f4f0cfb8a2164e438e32ad28013e06a272cb065d))
* **ws:** order items by their location path ([#424](https://github.com/chrreiter/HAventory/issues/424)) ([e9ea8de](https://github.com/chrreiter/HAventory/commit/e9ea8de71f59c7f13a982edc99ea32df90248ed4))
* **ws:** price category and tag facets against the active filter ([#422](https://github.com/chrreiter/HAventory/issues/422)) ([d6c73ad](https://github.com/chrreiter/HAventory/commit/d6c73ad6c11a7e9cd96f040d57a5c07af012dad0))


### Bug Fixes

* **ci:** guard the Python floor's copies ([#409](https://github.com/chrreiter/HAventory/issues/409)) ([0b4a98b](https://github.com/chrreiter/HAventory/commit/0b4a98b193eeb3669952f7f58ff802aff2ba6d76)), closes [#356](https://github.com/chrreiter/HAventory/issues/356) [#355](https://github.com/chrreiter/HAventory/issues/355)
* **storage:** stamp hex status colours at a version older builds refuse ([#443](https://github.com/chrreiter/HAventory/issues/443)) ([76bb7cc](https://github.com/chrreiter/HAventory/commit/76bb7cca0468d8ec22c6b589aadc0fffb0851e76)), closes [#436](https://github.com/chrreiter/HAventory/issues/436)
* **ws:** bound and type the WebSocket inputs ([#415](https://github.com/chrreiter/HAventory/issues/415)) ([2a77eb2](https://github.com/chrreiter/HAventory/commit/2a77eb2bcb25b88b8b730f2f07a2bdb0c2bd68d6))
* **ws:** close out V0.5.0 — area events, import counts, filter parsing ([#434](https://github.com/chrreiter/HAventory/issues/434)) ([2435a49](https://github.com/chrreiter/HAventory/commit/2435a49da216bceddbe0fae9372e973cac5e6910))


### Performance Improvements

* **storage:** stop copying the whole dataset on every save ([#429](https://github.com/chrreiter/HAventory/issues/429)) ([dc611fa](https://github.com/chrreiter/HAventory/commit/dc611fa0fa996288f61dbf8c27e62231cd8f14ac))

## [0.4.3](https://github.com/chrreiter/HAventory/compare/v0.4.2...v0.4.3) (2026-08-11)


### Bug Fixes

* **card:** the area mark and the check-out popover's thumb sizes ([#411](https://github.com/chrreiter/HAventory/issues/411)) ([c99ceeb](https://github.com/chrreiter/HAventory/commit/c99ceebdcb04e526f4addf9de90cfed8401f9afc))
* **card:** the v0.4.3 residuals — the full view's row check-out popover and the sheet's path crumb ([#407](https://github.com/chrreiter/HAventory/issues/407)) ([5f5e926](https://github.com/chrreiter/HAventory/commit/5f5e926354d6a7751942649ac9bec6f07949a942)), closes [#403](https://github.com/chrreiter/HAventory/issues/403)


### Documentation

* **dev:** add the V0.5.0 implementation plan ([#404](https://github.com/chrreiter/HAventory/issues/404)) ([32ffa74](https://github.com/chrreiter/HAventory/commit/32ffa7445b09e4549e8c3aee87e484de18412a5a))

## [0.4.2](https://github.com/chrreiter/HAventory/compare/v0.4.1...v0.4.2) (2026-08-11)


### Bug Fixes

* **card:** the ⋮ menu is placed against the viewport, out of every scroller's clip ([#395](https://github.com/chrreiter/HAventory/issues/395)) ([f780127](https://github.com/chrreiter/HAventory/commit/f78012762bc91c0f9ab05ed104fa17e24f591975)), closes [#389](https://github.com/chrreiter/HAventory/issues/389)
* **card:** v0.4.2 table and overflow-menu residuals from the v0.4.1 pass ([#400](https://github.com/chrreiter/HAventory/issues/400)) ([1e382d9](https://github.com/chrreiter/HAventory/commit/1e382d9dde14f1d12bd18f24b8e01fa20d815259)), closes [#399](https://github.com/chrreiter/HAventory/issues/399)

## [0.4.1](https://github.com/chrreiter/HAventory/compare/v0.4.0...v0.4.1) (2026-08-11)


### Bug Fixes

* **card:** Home Assistant reads the card's picker statics off the class ([#374](https://github.com/chrreiter/HAventory/issues/374)) ([de3fca5](https://github.com/chrreiter/HAventory/commit/de3fca5fc5826422fa4f1d3ba5f8efdf712e931b)), closes [#222](https://github.com/chrreiter/HAventory/issues/222)
* **card:** line the editor's check-out box up with the field beside it ([#368](https://github.com/chrreiter/HAventory/issues/368)) ([72fbc51](https://github.com/chrreiter/HAventory/commit/72fbc5156ea9bb7c5104913a28b3d894ae9ff6bf)), closes [#359](https://github.com/chrreiter/HAventory/issues/359)
* **card:** mark the area on a phone row instead of spelling it as a path ([#373](https://github.com/chrreiter/HAventory/issues/373)) ([52855d1](https://github.com/chrreiter/HAventory/commit/52855d1371e2982ba022d21bfca760cb3cbc41f2)), closes [#203](https://github.com/chrreiter/HAventory/issues/203)
* **card:** one chip vocabulary — tags blue everywhere, tag chips at chip size ([#367](https://github.com/chrreiter/HAventory/issues/367)) ([2a2185f](https://github.com/chrreiter/HAventory/commit/2a2185ff424d576ed103cf4bf00585113d997b04))
* **card:** rows stop being sized by the parts that cannot shrink ([#372](https://github.com/chrreiter/HAventory/issues/372)) ([57a012a](https://github.com/chrreiter/HAventory/commit/57a012aed7070e04e49705e86d82b3b7c86a1d34))
* **card:** the detail sheet writes custom-field keys for reading ([#393](https://github.com/chrreiter/HAventory/issues/393)) ([63ff14a](https://github.com/chrreiter/HAventory/commit/63ff14afa0bf41c7c69a8edba5c0fd77bd7be6d2)), closes [#383](https://github.com/chrreiter/HAventory/issues/383)
* **card:** the expanded view stops taking the card's touch sizing; sidebar rows match ([#369](https://github.com/chrreiter/HAventory/issues/369)) ([05537fe](https://github.com/chrreiter/HAventory/commit/05537fe4bfbc19362703565424452d15f8bd0c14))
* **card:** the full view's table stops cutting Location and Tags mid-content ([#394](https://github.com/chrreiter/HAventory/issues/394)) ([c0b4a26](https://github.com/chrreiter/HAventory/commit/c0b4a26ba13eea7bbd38096e3f9df9d129b00cda)), closes [#378](https://github.com/chrreiter/HAventory/issues/378)
* **card:** v0.4.1 copy fixes across the card's surfaces ([#390](https://github.com/chrreiter/HAventory/issues/390)) ([a0eeba3](https://github.com/chrreiter/HAventory/commit/a0eeba3ffd27216e3fdec022b715542ecd6681c5)), closes [#382](https://github.com/chrreiter/HAventory/issues/382)
* **card:** v0.4.1 list-row fixes for areas and checked-out items ([#392](https://github.com/chrreiter/HAventory/issues/392)) ([df9edab](https://github.com/chrreiter/HAventory/commit/df9edab485a8ef29b522ffa3a241592ed97a3a41)), closes [#379](https://github.com/chrreiter/HAventory/issues/379)
* **card:** v0.4.1 state and mark fixes across the card's surfaces ([#391](https://github.com/chrreiter/HAventory/issues/391)) ([3a3e489](https://github.com/chrreiter/HAventory/commit/3a3e489691f56c152feeb4558faf473e91175631)), closes [#388](https://github.com/chrreiter/HAventory/issues/388)


### Documentation

* record buttons as the card's reordering idiom ([#371](https://github.com/chrreiter/HAventory/issues/371)) ([5b951db](https://github.com/chrreiter/HAventory/commit/5b951db428c90edfaa677a818c3d5176c77cb7d5))

## [0.4.0](https://github.com/chrreiter/HAventory/compare/v0.3.3...v0.4.0) (2026-08-10)


### Features

* **backend:** serve attachments with Content-Disposition; land attachment verification probes ([#312](https://github.com/chrreiter/HAventory/issues/312)) ([6146a36](https://github.com/chrreiter/HAventory/commit/6146a361e367a72afa9b75e17b5c634fc676074e))
* **card:** adjustable column order; surface rejected saves in the full view ([#337](https://github.com/chrreiter/HAventory/issues/337)) ([a2ce539](https://github.com/chrreiter/HAventory/commit/a2ce5394265b50339d1386870388381dbbd05ba5))
* **card:** attach files by dropping them on the editor ([#338](https://github.com/chrreiter/HAventory/issues/338)) ([0a4d7c6](https://github.com/chrreiter/HAventory/commit/0a4d7c6b16ef93a305fd119f8dc92df445979013)), closes [#296](https://github.com/chrreiter/HAventory/issues/296)
* **card:** banners and row actions reach the full view and panel ([#346](https://github.com/chrreiter/HAventory/issues/346)) ([39a9cc8](https://github.com/chrreiter/HAventory/commit/39a9cc805e03402f4f2eb7f0c92b0758ef91e0c9))
* **card:** configurable quick-filter pills ([#339](https://github.com/chrreiter/HAventory/issues/339)) ([cc07185](https://github.com/chrreiter/HAventory/commit/cc07185b02fc63210384718ed6e1fbebe25aa285)), closes [#241](https://github.com/chrreiter/HAventory/issues/241)
* **card:** guarded attachment removal, escape discipline, first-run location create, visible upload progress ([#319](https://github.com/chrreiter/HAventory/issues/319)) ([8ac7adf](https://github.com/chrreiter/HAventory/commit/8ac7adfe62a72ab9cbe356be5d7f9267666f4a61))
* **card:** lightbox navigation; deduplicated document rows ([#324](https://github.com/chrreiter/HAventory/issues/324)) ([20b556c](https://github.com/chrreiter/HAventory/commit/20b556c0e7f9cebe5831ff819b18b0a795c6537c))
* **card:** organize is one click away; dense status rows; one delete confirmation ([#342](https://github.com/chrreiter/HAventory/issues/342)) ([7b9b2b2](https://github.com/chrreiter/HAventory/commit/7b9b2b2ab549d40b16b24b52acc662ab8d47c082))
* **card:** shared read view and lightbox on every surface ([#347](https://github.com/chrreiter/HAventory/issues/347)) ([5ab5750](https://github.com/chrreiter/HAventory/commit/5ab5750fbd5888f799a5ecf028f660ffc1bd41ef))
* custom statuses, PDF manuals and the photo UX pass (UI halves of [#260](https://github.com/chrreiter/HAventory/issues/260)/[#261](https://github.com/chrreiter/HAventory/issues/261)) ([#299](https://github.com/chrreiter/HAventory/issues/299)) ([1798946](https://github.com/chrreiter/HAventory/commit/1798946c846ddf04f8a8759d1b51ebcb39e2e747))
* item photos, attachment backend and status definitions (schema v6) ([#294](https://github.com/chrreiter/HAventory/issues/294)) ([87bd4d4](https://github.com/chrreiter/HAventory/commit/87bd4d462cb403756fa4d08cce9f75efb9185597))


### Bug Fixes

* **card:** a dirty editor always asks before discarding, on every close path ([#345](https://github.com/chrreiter/HAventory/issues/345)) ([8f3b57d](https://github.com/chrreiter/HAventory/commit/8f3b57de8047670b1b13bc635714360401e54e59))
* **card:** AA state-chip ink, distinct blue tones, status-toned filter chips ([#311](https://github.com/chrreiter/HAventory/issues/311)) ([74c787b](https://github.com/chrreiter/HAventory/commit/74c787bb15a163e775b89867ab1b679f580e2634))
* **card:** consistency sweep — cursors, buttons, copy, bulk check-out date ([#352](https://github.com/chrreiter/HAventory/issues/352)) ([9aaf2d0](https://github.com/chrreiter/HAventory/commit/9aaf2d0e2aa47230ec31028d7d7c6dd346457da9))
* **card:** deliver shell state to the inline editor through hv-list ([#327](https://github.com/chrreiter/HAventory/issues/327)) ([51f9507](https://github.com/chrreiter/HAventory/commit/51f95077cf487cb1e659f051f70c78ea0c6cbe88))
* **card:** editor geometry and type reconciliation; always-visible actions; honest custom-fields tally ([#343](https://github.com/chrreiter/HAventory/issues/343)) ([d0e15dc](https://github.com/chrreiter/HAventory/commit/d0e15dc8839c1f458ed4f7019896e44ddc63a261))
* **card:** host dialogs switch on the viewport, not the card width ([#341](https://github.com/chrreiter/HAventory/issues/341)) ([d715864](https://github.com/chrreiter/HAventory/commit/d7158646727da6688c29b633bd44dddf24f6757a))
* **card:** keep the open editor and its edits across filter, search and sort changes ([#336](https://github.com/chrreiter/HAventory/issues/336)) ([aa856d2](https://github.com/chrreiter/HAventory/commit/aa856d2d2cad4e7f76288830dfc3d6ed46ba664c)), closes [#332](https://github.com/chrreiter/HAventory/issues/332)
* **card:** keep unsaved edits and upload errors across same-item refreshes ([#306](https://github.com/chrreiter/HAventory/issues/306)) ([8a06a76](https://github.com/chrreiter/HAventory/commit/8a06a7650f75be2422665ea6c82c3962d3b2b2a3))
* **card:** make the Statuses tab usable on touch — stacking guard, real targets, legible swatches, editable default ([#317](https://github.com/chrreiter/HAventory/issues/317)) ([2113629](https://github.com/chrreiter/HAventory/commit/211362967cafe4e44e245b7fbbf05d8b39c948f4))
* **card:** price statuses from status_counts and survive payload-less item events ([#308](https://github.com/chrreiter/HAventory/issues/308)) ([11a29b6](https://github.com/chrreiter/HAventory/commit/11a29b61625a6734b996c3adf5e85f9522ee63e3))
* **card:** scroll organize-dialog disclosures into view; touch parity across all tabs ([#329](https://github.com/chrreiter/HAventory/issues/329)) ([072ff44](https://github.com/chrreiter/HAventory/commit/072ff44fe751a3865914df79cab7bfff304418a3))
* **card:** sticky name column, name-first table layout, anchored document marker ([#313](https://github.com/chrreiter/HAventory/issues/313)) ([20ae037](https://github.com/chrreiter/HAventory/commit/20ae037a7d186a8156fdd8aaa239fe7a6878bf13))
* **card:** tell the truth about a lost connection ([#351](https://github.com/chrreiter/HAventory/issues/351)) ([602bf71](https://github.com/chrreiter/HAventory/commit/602bf710b307653185f7a171548466c1ae93d727))
* **ws:** run upload consume and teardown off the event loop ([#330](https://github.com/chrreiter/HAventory/issues/330)) ([1e6c7e4](https://github.com/chrreiter/HAventory/commit/1e6c7e43cb6164d6040a08303d8b1f6db002c092))


### Documentation

* add v0.4.0 follow-up remediation plan for three parallel work packages ([#325](https://github.com/chrreiter/HAventory/issues/325)) ([d131346](https://github.com/chrreiter/HAventory/commit/d13134656bb61f47c746fe9a2d2c6d2b83e26870))
* **dev:** add v0.4.0 UI-audit remediation plan ([#305](https://github.com/chrreiter/HAventory/issues/305)) ([438c4cd](https://github.com/chrreiter/HAventory/commit/438c4cddd0920b5d13c105fa59d8d1489b334ecc))
* UI/UX audit for v0.4.0 optimization pass ([#304](https://github.com/chrreiter/HAventory/issues/304)) ([9376ce2](https://github.com/chrreiter/HAventory/commit/9376ce2e847dda9a40b58383940abf545aec09fe))
* v0.4.0 frontend completeness plan and campaign rules ([#335](https://github.com/chrreiter/HAventory/issues/335)) ([88fadb4](https://github.com/chrreiter/HAventory/commit/88fadb42af466620d127a67ecf00eecfe1ac32fe))

## [0.3.3](https://github.com/chrreiter/HAventory/compare/v0.3.2...v0.3.3) (2026-08-05)


### Bug Fixes

* **hooks:** stop the session hook destroying the integration env ([#290](https://github.com/chrreiter/HAventory/issues/290)) ([f675ec3](https://github.com/chrreiter/HAventory/commit/f675ec3284ce0c488268e912ea1390650ed2037e))
* V0.3.3 — clean-slate fixes ahead of V0.4.0 ([#287](https://github.com/chrreiter/HAventory/issues/287)) ([1cce96e](https://github.com/chrreiter/HAventory/commit/1cce96e1b337fcd2bcae7ed2bf33180e6a559a77))

## [0.3.2](https://github.com/chrreiter/HAventory/compare/v0.3.1...v0.3.2) (2026-08-05)


### Bug Fixes

* **test-harness:** close the WS session on every connect() failure path ([#270](https://github.com/chrreiter/HAventory/issues/270)) ([1f2bcca](https://github.com/chrreiter/HAventory/commit/1f2bccaa33e88767b931fd05af303802ac91b0bb)), closes [#266](https://github.com/chrreiter/HAventory/issues/266)


### Documentation

* add public-release review (competitive position, code audit, roadmap) ([#267](https://github.com/chrreiter/HAventory/issues/267)) ([345532a](https://github.com/chrreiter/HAventory/commit/345532a73be397dc8a4ceb8be551a32bd3f2846a))
* correct CLAUDE.md staging claims, retire the ledger, split docs/ and dev/ ([#271](https://github.com/chrreiter/HAventory/issues/271)) ([0bcb6e7](https://github.com/chrreiter/HAventory/commit/0bcb6e7929e933c79f0326c7bfc6d8981eb05b20)), closes [#269](https://github.com/chrreiter/HAventory/issues/269)
* **skills:** refresh stale test counts and frame them as a growth oracle ([#272](https://github.com/chrreiter/HAventory/issues/272)) ([a7081ee](https://github.com/chrreiter/HAventory/commit/a7081eea9a4e387e639d07fe4df822f4c799b13e)), closes [#265](https://github.com/chrreiter/HAventory/issues/265)
* **skills:** scope the Windows/Git Bash notes to the host they apply to ([#275](https://github.com/chrreiter/HAventory/issues/275)) ([a026a64](https://github.com/chrreiter/HAventory/commit/a026a643918c35fef6475a4885ecb753ef85eb46))

## [0.3.1](https://github.com/chrreiter/HAventory/compare/v0.3.0...v0.3.1) (2026-08-04)


### Bug Fixes

* **card:** bring the full view's table up to the card's accessibility bar ([#253](https://github.com/chrreiter/HAventory/issues/253)) ([c553470](https://github.com/chrreiter/HAventory/commit/c55347020dab6e9cc3ac2d04afdc2b173e1a15d6))
* **card:** give every informational chip one shared style ([#262](https://github.com/chrreiter/HAventory/issues/262)) ([796baed](https://github.com/chrreiter/HAventory/commit/796baed62b9cd39a56fb8178f8aee3ed4a1f3f12))
* **config:** declare single_config_entry in the manifest ([#257](https://github.com/chrreiter/HAventory/issues/257)) ([c60868c](https://github.com/chrreiter/HAventory/commit/c60868ca76b10c9e7c47c8cf66bb255e9bdfbdb4)), closes [#233](https://github.com/chrreiter/HAventory/issues/233)
* **search:** let short query fragments match mid-word ([#251](https://github.com/chrreiter/HAventory/issues/251)) ([7d3aece](https://github.com/chrreiter/HAventory/commit/7d3aece19ece0e7025a642f004eba40f9658a18e)), closes [#220](https://github.com/chrreiter/HAventory/issues/220)
* **ws:** persist before broadcasting so an event implies a durable write ([#250](https://github.com/chrreiter/HAventory/issues/250)) ([0841a37](https://github.com/chrreiter/HAventory/commit/0841a37a31d47ecb3081175edc88084df9ca7855)), closes [#221](https://github.com/chrreiter/HAventory/issues/221) [#247](https://github.com/chrreiter/HAventory/issues/247)

## [0.3.0](https://github.com/chrreiter/HAventory/compare/v0.2.0...v0.3.0) (2026-08-03)


### Features

* allow filing locations under empty areas in organize dialog ([#185](https://github.com/chrreiter/HAventory/issues/185)) ([f6059fc](https://github.com/chrreiter/HAventory/commit/f6059fca684acba2aaf7f688fc9ad5f0fd94bc8a))
* **card:** make item status a table column and a sidebar facet ([#240](https://github.com/chrreiter/HAventory/issues/240)) ([3e1cefe](https://github.com/chrreiter/HAventory/commit/3e1cefefb8b4076e8d194962924c2b9531953ac2))
* item status field (OK / Missing / Needs Repair) ([#238](https://github.com/chrreiter/HAventory/issues/238)) ([a8982f6](https://github.com/chrreiter/HAventory/commit/a8982f6b3a9075598b1a351b520d2b522fd3a365))


### Documentation

* make CLAUDE.md release-stable and re-verify its claims ([#215](https://github.com/chrreiter/HAventory/issues/215)) ([336cc58](https://github.com/chrreiter/HAventory/commit/336cc584e3dc7cec0f855c277b09e255ad0026aa)), closes [#213](https://github.com/chrreiter/HAventory/issues/213)
* point already-open tabs at a reload or the sidebar entry after install ([#237](https://github.com/chrreiter/HAventory/issues/237)) ([7349037](https://github.com/chrreiter/HAventory/commit/7349037ba40ea7a59e884d444e97e0f1ea7be883))

## [0.2.0](https://github.com/chrreiter/HAventory/compare/v0.1.1...v0.2.0) (2026-08-03)


### Features

* **card:** embedded full view, haventory-panel, and shared host surfaces ([#159](https://github.com/chrreiter/HAventory/issues/159)) ([08218f0](https://github.com/chrreiter/HAventory/commit/08218f0b87a6ac83d20ef8f19c22731d84fc1800))
* **card:** follow Home Assistant's area registry (item 75) ([#165](https://github.com/chrreiter/HAventory/issues/165)) ([04ff0b3](https://github.com/chrreiter/HAventory/commit/04ff0b3fbe9f16d2b3a381e93f303923ffd6ba1e))
* **card:** preview what the location editor's area select does (item 46) ([#172](https://github.com/chrreiter/HAventory/issues/172)) ([f699e3d](https://github.com/chrreiter/HAventory/commit/f699e3d6bcab2d73ef842cb37cb70a5598921d27))
* **card:** show an item's area everywhere a location is printed (item 38) ([#162](https://github.com/chrreiter/HAventory/issues/162)) ([9180d8f](https://github.com/chrreiter/HAventory/commit/9180d8f5cca371640d1571b38c459ab6716a9dca))
* **config:** name the card in the config flow ([#157](https://github.com/chrreiter/HAventory/issues/157)) ([1510959](https://github.com/chrreiter/HAventory/commit/15109591b5b0f3ed8888673c295e992a243e26ec))
* **frontend:** give the sidebar entry the HAventory mark ([#183](https://github.com/chrreiter/HAventory/issues/183)) ([65dd4c8](https://github.com/chrreiter/HAventory/commit/65dd4c81a7d2780a9a690db14f60e78a6a7c7e31))
* **frontend:** register HAventory as a sidebar panel ([#160](https://github.com/chrreiter/HAventory/issues/160)) ([d65ff64](https://github.com/chrreiter/HAventory/commit/d65ff6402240aabda18f924b86eaea5e636c4d71))
* **skill:** shoot the sidebar panel with the screenshot harness (item 69) ([#170](https://github.com/chrreiter/HAventory/issues/170)) ([e93f4a9](https://github.com/chrreiter/HAventory/commit/e93f4a9e13e7be6178d5b26e907e827f9bd640eb))
* sweep files an earlier release left in the install directory (item 57) ([#169](https://github.com/chrreiter/HAventory/issues/169)) ([7597f5e](https://github.com/chrreiter/HAventory/commit/7597f5e7034431db67f9cb888dffa2bd48315f64))


### Bug Fixes

* **api:** refuse WebSocket commands after config-entry removal ([#171](https://github.com/chrreiter/HAventory/issues/171)) ([22d6528](https://github.com/chrreiter/HAventory/commit/22d6528bbff8715667aeeeb1d06fedd39487e32e))
* **api:** refuse while no config entry is loaded, and let the card recover ([#176](https://github.com/chrreiter/HAventory/issues/176)) ([6a779d6](https://github.com/chrreiter/HAventory/commit/6a779d6dd8ad4279f8382f1b2969f86d07e905b6))
* **card:** announce filter state on the desktop panel's chips (item 34) ([#167](https://github.com/chrreiter/HAventory/issues/167)) ([0583c29](https://github.com/chrreiter/HAventory/commit/0583c295e782028882a053140730f698aa56a337))
* **card:** announce only the filter surface the width uses, and no aria-expanded on leaves ([#179](https://github.com/chrreiter/HAventory/issues/179)) ([1c0c1a9](https://github.com/chrreiter/HAventory/commit/1c0c1a9818ecb8e4971a5511200e8603a2d01c95))
* **card:** say what a filter disclosure opens, and paint the sheet's rows as toggles ([#174](https://github.com/chrreiter/HAventory/issues/174)) ([4d005fd](https://github.com/chrreiter/HAventory/commit/4d005fdb5a3e53327f42fe7dec85000483084999))
* **card:** say what every remaining disclosure opens ([#177](https://github.com/chrreiter/HAventory/issues/177)) ([28f5ccd](https://github.com/chrreiter/HAventory/commit/28f5ccd9d3a288e85caf9f83f235ef3873707b78))
* **card:** size the area chip like the tree rows it heads ([#181](https://github.com/chrreiter/HAventory/issues/181)) ([67ef6bb](https://github.com/chrreiter/HAventory/commit/67ef6bb2ebf9c52c818fed13bf3b9c28ea8039f9))
* **e2e:** let the live-update smoke discover the view holding the card ([#182](https://github.com/chrreiter/HAventory/issues/182)) ([6fd4d9d](https://github.com/chrreiter/HAventory/commit/6fd4d9d15fe971a084c9d299f83f5776243ef2c2))
* location rename must not bump subtree item versions (item 23) ([#168](https://github.com/chrreiter/HAventory/issues/168)) ([9d1daa7](https://github.com/chrreiter/HAventory/commit/9d1daa702345c61fcf5897146db2ffb4f114c74f))
* **skill:** ask the instance where the card lives instead of hard-coding it ([#178](https://github.com/chrreiter/HAventory/issues/178)) ([c2f99ce](https://github.com/chrreiter/HAventory/commit/c2f99ce2027da3000db9b2316060b5bc0a946103))
* **skill:** point the screenshot harness at the dashboard the card lives on ([#175](https://github.com/chrreiter/HAventory/issues/175)) ([3607706](https://github.com/chrreiter/HAventory/commit/36077061a989b03f7d8414843b763035ca05959d))
* **skill:** submit the options form the way the flow shapes it ([#180](https://github.com/chrreiter/HAventory/issues/180)) ([5a8521e](https://github.com/chrreiter/HAventory/commit/5a8521e6e21a17614d845ab6788a55360388f4e5))


### Documentation

* **open-items:** collect and triage [#162](https://github.com/chrreiter/HAventory/issues/162)'s open items ([#163](https://github.com/chrreiter/HAventory/issues/163)) ([ea95457](https://github.com/chrreiter/HAventory/commit/ea9545731b35346aa0cf661c46207460880448f7))
* **open-items:** reconcile the ledger after the v0.2.0 payload batch ([#173](https://github.com/chrreiter/HAventory/issues/173)) ([6908efc](https://github.com/chrreiter/HAventory/commit/6908efc1e07f30cfe9abea19e7d11e9e6bac77a3))
* **open-items:** reconcile the ledger and re-scope pre-v1.0 ([#161](https://github.com/chrreiter/HAventory/issues/161)) ([8eb844a](https://github.com/chrreiter/HAventory/commit/8eb844a687f620af52e7f737674e684c3d2ed695))
* plan the sidebar panel for the post-Overview-redesign frontend ([#156](https://github.com/chrreiter/HAventory/issues/156)) ([0464966](https://github.com/chrreiter/HAventory/commit/04649664dfa08edf5d931832800542b85dead6f8))

## [0.1.1](https://github.com/chrreiter/HAventory/compare/v0.1.0...v0.1.1) (2026-07-31)


### Bug Fixes

* **card:** survive Home Assistant's custom element registry swap ([#151](https://github.com/chrreiter/HAventory/issues/151)) ([ea416df](https://github.com/chrreiter/HAventory/commit/ea416df277de1018d4b147b224484b2d16414a78))

## [0.1.0](https://github.com/chrreiter/HAventory/compare/v0.0.1...v0.1.0) (2026-07-31)


### ⚠ BREAKING CHANGES

* **card:** replace the proof-of-concept UI with the revamped card ([#111](https://github.com/chrreiter/HAventory/issues/111))
* **storage:** DomainStore.async_load now raises StorageError for corrupted payloads or failed migrations instead of silently returning an empty dataset. This surfaces configuration/migration issues early during setup.

### Features

* **areas:** add list_areas function to retrieve area information ([38bbbaf](https://github.com/chrreiter/HAventory/commit/38bbbaf8973091af521de872220bb7ca00067615))
* **areas:** enhance area registry retrieval for compatibility with async and sync contexts ([b608a0c](https://github.com/chrreiter/HAventory/commit/b608a0ccb3dc04677134ad80144e58233abeb7c8))
* auto-register HAventory card as Lovelace resource ([8899122](https://github.com/chrreiter/HAventory/commit/8899122acf0ad22979ef1eb9e618534a9d34933b))
* auto-register HAventory card asset ([0861c0d](https://github.com/chrreiter/HAventory/commit/0861c0d920740d6c854a6b7896fc770cd186c5ae))
* Auto-register HAventory card in Lovelace ([3c37d14](https://github.com/chrreiter/HAventory/commit/3c37d14af323525bdfb4612d5f6ef333d7843ca5))
* **card:** category/tag autocomplete in the item dialog ([#82](https://github.com/chrreiter/HAventory/issues/82)) ([5d6ba5f](https://github.com/chrreiter/HAventory/commit/5d6ba5f27bd617bdb438e0aec8a426ce416c8916))
* **card:** dedicated category browser with drill-down ([#83](https://github.com/chrreiter/HAventory/issues/83)) ([af9e42e](https://github.com/chrreiter/HAventory/commit/af9e42e4dab0df0e393f74ade866fa9f093712e5))
* **card:** dedicated tag browser with drill-down ([#84](https://github.com/chrreiter/HAventory/issues/84)) ([314cdca](https://github.com/chrreiter/HAventory/commit/314cdcac9aa77f1374f3a746ea5f1ee4a26bfc84))
* **card:** replace the proof-of-concept UI with the revamped card ([#111](https://github.com/chrreiter/HAventory/issues/111)) ([20ff2d6](https://github.com/chrreiter/HAventory/commit/20ff2d6f7ad5c17084ce6f30abfdc0ec82732be2))
* **card:** user-selectable list columns, persisted ([#85](https://github.com/chrreiter/HAventory/issues/85)) ([303f960](https://github.com/chrreiter/HAventory/commit/303f9608ab683872f1b694e3e47b2447be3ceb37))
* **ci:** enable release automation and check the version agrees everywhere ([#142](https://github.com/chrreiter/HAventory/issues/142)) ([a5e98e3](https://github.com/chrreiter/HAventory/commit/a5e98e3513f23b4a0fb8b1949ff8c00597344a04))
* **ci:** package the integration as a HACS zip release asset ([#148](https://github.com/chrreiter/HAventory/issues/148)) ([0278268](https://github.com/chrreiter/HAventory/commit/02782681a0e4fc52bc7c0296149e26ec60812fb6))
* create and edit locations directly from the HAventory card ([e06b00b](https://github.com/chrreiter/HAventory/commit/e06b00b531074b0460cbca809d30399c68a4020c))
* custom-fields UI in the item dialog + distinct field keys ([#86](https://github.com/chrreiter/HAventory/issues/86)) ([d9ee375](https://github.com/chrreiter/HAventory/commit/d9ee37595cc11e6f30b37ac0e52714946cfbb255))
* **frontend:** add location editing support ([47470b1](https://github.com/chrreiter/HAventory/commit/47470b1f01570def2a242ad8d274ce381f457855))
* **frontend:** enhance location selector with area context display ([8fb9c63](https://github.com/chrreiter/HAventory/commit/8fb9c6373dc0fe4fb730867a44963539952ab7dd))
* **frontend:** improve location creation UX with area assignment ([8b0b388](https://github.com/chrreiter/HAventory/commit/8b0b388591cf4968b506f2b76afaed0d4d309415))
* **frontend:** update location property to include area_id ([a378ead](https://github.com/chrreiter/HAventory/commit/a378ead166058bfb682610dec0bfb36f36c70cf0))
* **haventory:** complete Phase 1 — initial backend integration and dev add-on ([#11](https://github.com/chrreiter/HAventory/issues/11)) ([ac3a415](https://github.com/chrreiter/HAventory/commit/ac3a4157979cac75e3c3f7631458edb89e917d81))
* JSON import/export for backup & restore (WP3.5) ([#89](https://github.com/chrreiter/HAventory/issues/89)) ([d05639d](https://github.com/chrreiter/HAventory/commit/d05639d34d5f999e598df60952a98f239786ec5d))
* **models:** add area_id to Location and ItemFilter ([3dbf329](https://github.com/chrreiter/HAventory/commit/3dbf3291a6b0ced3781dc9c9344bf6fe7f64ba58))
* **repository, ws:** enhance location management with area_id support ([c48f292](https://github.com/chrreiter/HAventory/commit/c48f292190ac703189df2f5eb460a7760574b8bd))
* **repository:** add O(1) location hierarchy index and filtering ([#42](https://github.com/chrreiter/HAventory/issues/42)) ([3882dbc](https://github.com/chrreiter/HAventory/commit/3882dbcdb3313f063948149e9adbf07ac014daaf))
* **repository:** enhance area indexing for locations and items ([da0afaa](https://github.com/chrreiter/HAventory/commit/da0afaa33a0c66ff91a06694a508b512cf58ef45))
* **repository:** implement area propagation for location management ([8623da1](https://github.com/chrreiter/HAventory/commit/8623da1a39289dc2d0476d1b21c761625a95e6b7))
* **scripts:** add backend stress test for persistence and concurrency ([2253f41](https://github.com/chrreiter/HAventory/commit/2253f41fb36cd62ca9ad3e28bbe45a282866ed0f))
* serve the Lovelace card from the integration package ([#147](https://github.com/chrreiter/HAventory/issues/147)) ([ea8d038](https://github.com/chrreiter/HAventory/commit/ea8d038513c27762fcc861c85923189679ef628b))
* **services:** expose area_id for location_create and location_update ([dd3ceec](https://github.com/chrreiter/HAventory/commit/dd3ceecf1efeb5f279be137c1e1baeba468037ca))
* set the minimum supported Home Assistant version to 2026.3.1 ([#141](https://github.com/chrreiter/HAventory/issues/141)) ([876e0ae](https://github.com/chrreiter/HAventory/commit/876e0ae7caec50e324ec0affa542d01d476bf65e))
* settle inspection_date as the next inspection due, with a count, filter and card surfaces ([#133](https://github.com/chrreiter/HAventory/issues/133)) ([5198570](https://github.com/chrreiter/HAventory/commit/5198570d4eb5982fccbf239790b35dc14b46e1df))
* **storage:** add startup health check for storage integrity ([2adcc2e](https://github.com/chrreiter/HAventory/commit/2adcc2e9ebbaebb985c05e4ae3b305beba92bef6))
* **storage:** add startup health check for storage integrity ([3ac56f9](https://github.com/chrreiter/HAventory/commit/3ac56f94103f5a6c3e7cfd093f320bb0d452f557))
* **tests:** add online test for area registry e2e creation ([ef5696d](https://github.com/chrreiter/HAventory/commit/ef5696dd7597539704457beaf02372daf0688542))
* **tests:** add online test for areas/list and location area_id validation ([46cec3b](https://github.com/chrreiter/HAventory/commit/46cec3bd5ae4b0cf965dba44a973e7b4c3ec32bf))
* **tests:** enable area mutations for online tests ([f106bb5](https://github.com/chrreiter/HAventory/commit/f106bb56e98861bc278cc6821d7fca51810fedd7))
* **tests:** enhance offline tests for area and location management ([e8a5039](https://github.com/chrreiter/HAventory/commit/e8a5039f4fa6c58d0c531d796511d618c52147f4))
* WP2 backend-parity UI (date sorts, location delete/move, health panel, orphans filter) ([#79](https://github.com/chrreiter/HAventory/issues/79)) ([2390498](https://github.com/chrreiter/HAventory/commit/23904988c5bad9ce9fcba18e9a224ea86c08f8ce))
* WP4 stability hardening ([#91](https://github.com/chrreiter/HAventory/issues/91)) ([390cba6](https://github.com/chrreiter/HAventory/commit/390cba6c3f41f972acc0f60c070523fd30230412))
* **ws:** add distinct_values command for categories and tags ([#81](https://github.com/chrreiter/HAventory/issues/81)) ([bcd0e31](https://github.com/chrreiter/HAventory/commit/bcd0e31c58af106f05dfb02252fec2f48ec4488f))
* **ws:** add per-location item counts and filtered list totals ([#104](https://github.com/chrreiter/HAventory/issues/104)) ([37d1e59](https://github.com/chrreiter/HAventory/commit/37d1e596f2f16da2b73d0da5d5c7c36119aca3a2))


### Bug Fixes

* add null check for lovelace_data.resources ([11d933a](https://github.com/chrreiter/HAventory/commit/11d933ae47c13851053569316c5effaf09886d53))
* cache-bust the Lovelace card resource URL ([#122](https://github.com/chrreiter/HAventory/issues/122)) ([4dee9dd](https://github.com/chrreiter/HAventory/commit/4dee9dd643bd9fa32ead96010e522173ab323817))
* **card:** make the table's select-all checkbox visible before it is used ([#130](https://github.com/chrreiter/HAventory/issues/130)) ([7116138](https://github.com/chrreiter/HAventory/commit/71161388170810823b865c8674af1d38ec463c78))
* **card:** open the import sheet from the empty state and stop clipping the overflow menu ([#119](https://github.com/chrreiter/HAventory/issues/119)) ([f3b77b3](https://github.com/chrreiter/HAventory/commit/f3b77b3902c51d325a9f498d572427511f094ef4))
* **card:** reflect live inventory changes from WS subscriptions ([#93](https://github.com/chrreiter/HAventory/issues/93)) ([ab49a1a](https://github.com/chrreiter/HAventory/commit/ab49a1a31a1d59c38970289bc490f09220a9c2f4))
* **card:** retry a rate-limited subscribe and show that live updates are paused ([#128](https://github.com/chrreiter/HAventory/issues/128)) ([4082f76](https://github.com/chrreiter/HAventory/commit/4082f76b72474d937180f1d43e7ea185a9dd7b00))
* **card:** say what the location area dropdown's default option does ([#126](https://github.com/chrreiter/HAventory/issues/126)) ([deac2b4](https://github.com/chrreiter/HAventory/commit/deac2b4d2ca6f8466e998c9d80c3a7ebbee3a444))
* **card:** stop the import sheet promising Replace deletes ([#113](https://github.com/chrreiter/HAventory/issues/113)) ([57aa632](https://github.com/chrreiter/HAventory/commit/57aa632232ff1cb2e28830427bf5453b6bf87db0))
* CI formatting gate + non-destructive online smoke tests ([#90](https://github.com/chrreiter/HAventory/issues/90)) ([4cf79fd](https://github.com/chrreiter/HAventory/commit/4cf79fd3793b5d1eb7e39905a95c708e3220d3ee))
* **ci:** pin scorecard/codeql actions to real commit SHAs ([#77](https://github.com/chrreiter/HAventory/issues/77)) ([f4ffeb5](https://github.com/chrreiter/HAventory/commit/f4ffeb57ccfa6ba08b199c7db68a3fc951817258))
* **init:** clean up the Lovelace resource on config-entry removal ([#121](https://github.com/chrreiter/HAventory/issues/121)) ([c3d6223](https://github.com/chrreiter/HAventory/commit/c3d6223031d853568af1deaa45771849066baa4d))
* **init:** read the card's cache-buster version off the loop ([#132](https://github.com/chrreiter/HAventory/issues/132)) ([bbbdf42](https://github.com/chrreiter/HAventory/commit/bbbdf4248a5b40f74eaa363dfc32e53dc183c038))
* **logging:** log client-recoverable rejections at WARNING without a traceback ([#124](https://github.com/chrreiter/HAventory/issues/124)) ([c5f2b6a](https://github.com/chrreiter/HAventory/commit/c5f2b6a82b701d822cfbb2148478d071928be1bf))
* make the list_items post-filter accent-insensitive (NFKD) ([#75](https://github.com/chrreiter/HAventory/issues/75)) ([ec86cbd](https://github.com/chrreiter/HAventory/commit/ec86cbd32961f1132088484133aa69a7c9a6ba25))
* match the card's Lovelace resource by path, not by exact URL ([#114](https://github.com/chrreiter/HAventory/issues/114)) ([87784b5](https://github.com/chrreiter/HAventory/commit/87784b5ea2f111a6a3173d40cf7b0a52975f4eea))
* prevent data loss from concurrent persistence and bulk operation failures ([ddab483](https://github.com/chrreiter/HAventory/commit/ddab48310b1e65ee2d428c42280d9116dc29b55f))
* **scripts:** deploy via reload_addon.sh in stress_test.py ([#99](https://github.com/chrreiter/HAventory/issues/99)) ([263b471](https://github.com/chrreiter/HAventory/commit/263b471a1d8c8453380d8bbf8530a2ad9f261437))
* **services:** await service handlers instead of dropping them on the executor ([#136](https://github.com/chrreiter/HAventory/issues/136)) ([2e92885](https://github.com/chrreiter/HAventory/commit/2e92885c27e7e80ea86d097156882f92c99c888b))
* **services:** surface service errors and cleanup WebSocket subscriptions ([07bc8ff](https://github.com/chrreiter/HAventory/commit/07bc8ffb84bb02ec8a0841cba14d44a123395d53))
* **services:** surface service errors to users ([356569e](https://github.com/chrreiter/HAventory/commit/356569e03b07af8a30025f6c26a19b7d7b636ba9))
* **storage:** call migration function and add startup health check ([5d4b4d7](https://github.com/chrreiter/HAventory/commit/5d4b4d7251a262953aa150ac2d1247ba6ec09a3d))
* **storage:** call migration function instead of assigning reference ([b22522c](https://github.com/chrreiter/HAventory/commit/b22522c24cb13b88af281d952ced8007636ced47))
* **storage:** pin HA Store version and fix WS subscription dict ([d431916](https://github.com/chrreiter/HAventory/commit/d431916cf84265b1c80cfbfa478d03bc91c62174))
* **storage:** refuse a schema downgrade instead of relabelling newer data ([#120](https://github.com/chrreiter/HAventory/issues/120)) ([7d875fd](https://github.com/chrreiter/HAventory/commit/7d875fd1225f0f701c425a20d2d099d82eb5f078))
* **storage:** schedule the debounced persist as an HA tracked task ([#123](https://github.com/chrreiter/HAventory/issues/123)) ([2064815](https://github.com/chrreiter/HAventory/commit/206481555ad360dd586d1bee7da5c1549d4f64b5))
* **storage:** use constant HA Store version to avoid migration errors ([1c59e7e](https://github.com/chrreiter/HAventory/commit/1c59e7e1949708bede22b7888fdbf4c6ba08b577))
* **tests:** stop using deprecated asyncio event loop policy APIs on Windows ([#106](https://github.com/chrreiter/HAventory/issues/106)) ([1ccd090](https://github.com/chrreiter/HAventory/commit/1ccd090f84396919344d920722fbd7e43df32f83))
* **ws:** add cleanup for WebSocket subscriptions on connection close ([ad14920](https://github.com/chrreiter/HAventory/commit/ad14920b450c5a8976f7d3e4f05857d7b09010c5))
* **ws:** add missing area_id to location/tree endpoint ([cb2eec1](https://github.com/chrreiter/HAventory/commit/cb2eec1f4d2358fc792d43cf0b9d11dd85d050a2))
* **ws:** register subscriptions in HA's connection registry for clean teardown ([#94](https://github.com/chrreiter/HAventory/issues/94)) ([2d47d43](https://github.com/chrreiter/HAventory/commit/2d47d43df223fecbf2cc8ddd6d7d1bba117bc6af))
* **ws:** stop stamping a slotted attribute on ActiveConnection ([#97](https://github.com/chrreiter/HAventory/issues/97)) ([1e69a53](https://github.com/chrreiter/HAventory/commit/1e69a53aa45d54e2d3d5fe01d628b4efe686a350))
* **ws:** use regular dict for subscriptions bucket ([2c98657](https://github.com/chrreiter/HAventory/commit/2c98657e67be5149beb2cc3382af4f882c914979))


### Documentation

* add v1.0 release testing plan and release-readiness open items ([#112](https://github.com/chrreiter/HAventory/issues/112)) ([3f84771](https://github.com/chrreiter/HAventory/commit/3f8477123ed9decf5a8a5bd95b36a4ea9c9af077))
* **api:** correct check_out due_date to optional, matching the schema ([#105](https://github.com/chrreiter/HAventory/issues/105)) ([1ebbaa7](https://github.com/chrreiter/HAventory/commit/1ebbaa7395973cc9bdfc94c88f6b3329b2a2b2db))
* backend_api_contract, data_shapes, frontend_architecture; README noted. ([d9ee375](https://github.com/chrreiter/HAventory/commit/d9ee37595cc11e6f30b37ac0e52714946cfbb255))
* catalog open items from closed PRs (impact/effort, pre/post-v1.0) ([#92](https://github.com/chrreiter/HAventory/issues/92)) ([83558ae](https://github.com/chrreiter/HAventory/commit/83558ae4a55e8bc4091249fbb2a7717c3527ec95))
* document manual card resource for YAML-mode Lovelace ([#125](https://github.com/chrreiter/HAventory/issues/125)) ([a16e9f7](https://github.com/chrreiter/HAventory/commit/a16e9f7ee60f7257722bbf7a4d38f8d59cc3ceeb))
* document service error surfacing and WS cleanup ([e936ccb](https://github.com/chrreiter/HAventory/commit/e936ccbad5115ade4ffaf2c85f05beda4835304a))
* fix data_shapes.md type errors and missing fields ([ef7592d](https://github.com/chrreiter/HAventory/commit/ef7592db0972af9800dd781bc279b2daa4d0b424))
* fix doc drift (inspection_date, import dialog, locations subscription) ([#102](https://github.com/chrreiter/HAventory/issues/102)) ([8d512e5](https://github.com/chrreiter/HAventory/commit/8d512e508aad683d9eb929a0f2389718f9eaec2e))
* note browser refresh required after first card installation ([db6069c](https://github.com/chrreiter/HAventory/commit/db6069c2537427e6cf8f736b167f8e76c87624fb))
* note browser refresh required after first card installation ([ae5d694](https://github.com/chrreiter/HAventory/commit/ae5d6942aac71f97f51b0509ce280969e282d32d))
* **open-items:** track item/list unknown-filter-key leniency ([#24](https://github.com/chrreiter/HAventory/issues/24)) ([#101](https://github.com/chrreiter/HAventory/issues/101)) ([a22dbd1](https://github.com/chrreiter/HAventory/commit/a22dbd1521654dfeffc653af38a49de035ee0da9))
* **open-items:** track WP4 stress-test follow-ups (persistence, input hardening) ([#95](https://github.com/chrreiter/HAventory/issues/95)) ([4ac7b9d](https://github.com/chrreiter/HAventory/commit/4ac7b9dcc97c27746fe41cb712d83318c2f8ba42))
* plan the card shipping rework (integration-served bundle, zip_release) ([#146](https://github.com/chrreiter/HAventory/issues/146)) ([7ba749d](https://github.com/chrreiter/HAventory/commit/7ba749d856127e360651c91ecbdbd19525f50a62))
* publish a Known limitations section in the README ([#129](https://github.com/chrreiter/HAventory/issues/129)) ([a0ca70d](https://github.com/chrreiter/HAventory/commit/a0ca70dd8e212264e1e9f52e4478a975fbf306bb))
* **README:** document smoke_online.ps1 usage with env gating and invocation ([621ff60](https://github.com/chrreiter/HAventory/commit/621ff600e412cb1f1f3a56227629e043c8b52e08))
* reconcile open-items against 2026-07-27 fix batch ([#131](https://github.com/chrreiter/HAventory/issues/131)) ([406e031](https://github.com/chrreiter/HAventory/commit/406e031a49fce602e274d921d31a629ee53ae65c))
* record the live evidence for open item 32 and its release-gate collision ([#115](https://github.com/chrreiter/HAventory/issues/115)) ([5055232](https://github.com/chrreiter/HAventory/commit/50552323dfc2b89ea4e6c4ef5f778fc2c0a6bae8))
* **skill:** record Git Bash path conversion as a gotcha ([#117](https://github.com/chrreiter/HAventory/issues/117)) ([58531d8](https://github.com/chrreiter/HAventory/commit/58531d82abd3581a398b4d3a90f394b3429d1516))
* state that import matches entities by id, never by name ([#127](https://github.com/chrreiter/HAventory/issues/127)) ([7d359ec](https://github.com/chrreiter/HAventory/commit/7d359ec5719207d49ebe0fa240898b71fbcf4bb5))
* track four open items found during live release testing ([#118](https://github.com/chrreiter/HAventory/issues/118)) ([f671b63](https://github.com/chrreiter/HAventory/commit/f671b63717e2ab66a4a1396968c4e12554597c31))
* truth up the README's rate-limiting and calendar-entity claims ([#137](https://github.com/chrreiter/HAventory/issues/137)) ([8f3ee69](https://github.com/chrreiter/HAventory/commit/8f3ee69393a1685bf8cb5e7e27de83bb316f9a54))
* update WS cleanup description (close callbacks only) ([48010b2](https://github.com/chrreiter/HAventory/commit/48010b29ca491d83e8d961dc0fbce8133e4f4fca))


### Tests

* **storage:** add offline test ensuring migration failure returns empty and does not overwrite original payload ([ac3a415](https://github.com/chrreiter/HAventory/commit/ac3a4157979cac75e3c3f7631458edb89e917d81))
